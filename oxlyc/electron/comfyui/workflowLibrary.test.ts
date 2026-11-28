import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { WorkflowLibrary, runtimeWorkflowSources } from './workflowLibrary';
import { handleWorkflowUserData } from './workflowUserData';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0).reverse()) fn(); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-library-'));
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name: string, data = '{"nodes":[],"version":0.4}') => {
    const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); return file;
  };
  write('source/nested/画布.json'); write('source/api.json', '{"1":{"class_type":"EmptyImage","inputs":{}}}'); write('source/ignore.txt');
  return { root, write, sources: [{ directory: path.join(root, 'source'), label: '环境 A/已保存' }] };
}
async function serve(project: string, library: WorkflowLibrary) {
  const root = path.join(project, 'userdata');
  const server = http.createServer((req, res) => {
    void handleWorkflowUserData(root, req, res, library).catch(error => { res.writeHead(500).end(error.message); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const file = (name: string, options?: RequestInit) => fetch(base + '/userdata/' + encodeURIComponent(name), options);
  const list = async () => (await fetch(base + '/userdata?dir=workflows&recurse=true&full_info=true')).json() as Promise<Array<{ path: string }>>;
  return { base, file, list, root };
}

describe('environment workflow libraries', () => {
  it('discovers saved and package libraries for the selected SimpAI core, including arbitrary installation roots', () => {
    const { root, write } = fixture();
    for (const name of ['main.py', 'comfy/cli_args.py']) write('disk F/绘画包/SimpAI_Studio/comfy/' + name, '');
    write('disk F/绘画包/python_embeded/python.exe', '');
    write('disk F/绘画包/SimpAI_Studio/comfy/user/default/workflows/own.json');
    write('disk F/绘画包/SimpAI_Studio/workflows/preset.json');
    const spec = { root: path.join(root, 'data'), directory: path.join(root, 'disk F/绘画包/SimpAI_Studio/comfy'), python: path.join(root, 'disk F/绘画包/python_embeded/python.exe'), port: 28188 };
    expect(runtimeWorkflowSources(spec).map(source => path.relative(root, source.directory).replace(/\\/g, '/'))).toEqual([
      'disk F/绘画包/SimpAI_Studio/comfy/user/default/workflows', 'disk F/绘画包/SimpAI_Studio/workflows',
    ]);
  });
  it('shows native recursive and v2 directory listings without copying source files or unrelated settings', async () => {
    const { root, sources, write } = fixture(); write('source/comfy.settings.txt', 'private');
    const library = new WorkflowLibrary(path.join(root, 'project'), sources), api = await serve(path.join(root, 'project'), library);
    const list = await api.list(); expect(list).toHaveLength(2);
    const top = await (await fetch(api.base + '/v2/userdata?path=workflows')).json();
    expect(top).toMatchObject([{ name: '环境工作流', type: 'directory', path: 'workflows/环境工作流' }]);
    const named = 'workflows/' + list.find(item => item.path.endsWith('画布.json'))!.path;
    expect(await (await api.file(named)).json()).toMatchObject({ nodes: [] });
    expect(fs.existsSync(path.join(api.root, named))).toBe(false);
    const split = await (await fetch(api.base + '/userdata?dir=workflows&recurse=true&split=true')).json();
    expect(split[0]).toEqual([list[0].path, ...list[0].path.split('/')]);
  });
  it('saves, renames and hides library items only in this project; reopening preserves edits and hides', async () => {
    const { root, sources } = fixture(); const project = path.join(root, 'project');
    const library = new WorkflowLibrary(project, sources), api = await serve(project, library);
    const original = fs.readFileSync(path.join(root, 'source/api.json'), 'utf8');
    const name = [...(await library.files()).keys()].find(item => item.endsWith('/api.json'))!;
    expect((await api.file(name, { method: 'POST', body: 'edited', headers: {} })).status).toBe(200);
    expect(await (await api.file(name)).text()).toBe('edited');
    expect(fs.readFileSync(path.join(root, 'source/api.json'), 'utf8')).toBe(original);
    const other = await serve(path.join(root, 'other-project'), new WorkflowLibrary(path.join(root, 'other-project'), sources));
    expect(await (await other.file(name)).text()).toBe(original);
    expect((await fetch(api.base + '/userdata/' + encodeURIComponent(name) + '/move/' + encodeURIComponent('workflows/renamed.json'), { method: 'POST' })).status).toBe(200);
    expect(await (await api.file('workflows/renamed.json')).text()).toBe('edited');
    expect((await api.file(name)).status).toBe(404);
    const reopened = await serve(project, new WorkflowLibrary(project, sources));
    expect((await reopened.file(name)).status).toBe(404);
    expect(await (await reopened.file('workflows/renamed.json')).text()).toBe('edited');
    const remaining = [...(await library.files()).keys()][0];
    expect((await api.file(remaining, { method: 'DELETE' })).status).toBe(204);
    expect(fs.existsSync(path.join(root, 'source/nested/画布.json'))).toBe(true);
    expect((await other.file(remaining)).status).toBe(200);
  });
  it('copies on rename even before any save and refuses overwriting an existing source name', async () => {
    const { root, sources } = fixture(); const library = new WorkflowLibrary(path.join(root, 'project'), sources), api = await serve(path.join(root, 'project'), library);
    const names = [...(await library.files()).keys()];
    expect((await fetch(api.base + '/userdata/' + encodeURIComponent(names[0]) + '/move/' + encodeURIComponent(names[1]) + '?overwrite=false', { method: 'POST' })).status).toBe(409);
    expect((await fetch(api.base + '/userdata/' + encodeURIComponent(names[0]) + '/move/' + encodeURIComponent('workflows/copy.json'), { method: 'POST' })).status).toBe(200);
    expect((await api.file('workflows/copy.json')).status).toBe(200);
    expect(fs.readdirSync(path.join(root, 'source'))).toContain('api.json');
  });
  it('switches source libraries without replacing saved project files; refresh sees newly saved source workflows', async () => {
    const { root, sources, write } = fixture(); const project = path.join(root, 'project');
    const apiA = await serve(project, new WorkflowLibrary(project, sources));
    await apiA.file('workflows/project.json', { method: 'POST', body: 'project draft' });
    write('other-disk/same-name.json');
    const apiB = await serve(project, new WorkflowLibrary(project, [{ directory: path.join(root, 'other-disk'), label: '环境 B/已保存' }]));
    const listedB = await apiB.list(); expect(listedB.map(item => item.path).join()).toContain('环境 B');
    expect(listedB.map(item => item.path).join()).not.toContain('环境 A');
    expect(await (await apiB.file('workflows/project.json')).text()).toBe('project draft');
    write('other-disk/new.json'); expect(await apiB.list()).toHaveLength(3);
  });
  it('does not traverse symlinks, arbitrary source files, or user-supplied paths', async () => {
    const { root, sources, write } = fixture(); write('outside/secret.json');
    fs.symlinkSync(path.join(root, 'outside'), path.join(root, 'source', 'junction'), process.platform === 'win32' ? 'junction' : 'dir');
    const library = new WorkflowLibrary(path.join(root, 'project'), sources), api = await serve(path.join(root, 'project'), library);
    expect([...(await library.files()).keys()]).toHaveLength(2);
    expect((await api.file('../outside/secret.json')).status).toBe(500);
  });
  it('reads remote services via GET only and does not trust returned traversal paths', async () => {
    const { root } = fixture(); const touched: string[] = [];
    const server = http.createServer((req, res) => {
      touched.push(req.method!); res.setHeader('content-type', 'application/json');
      res.end(req.url!.startsWith('/userdata?') ? JSON.stringify([{ path: 'nested/test.json', size: 12 }, { path: '../secret.json' }, { path: 'C:/secret.json' }]) : '{"nodes":[]}');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); cleanup.push(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const library = new WorkflowLibrary(path.join(root, 'project'), [], base), api = await serve(path.join(root, 'project'), library);
    const files = await library.files(); expect(files.size).toBe(1);
    const name = [...files.keys()][0]; expect(await (await api.file(name)).json()).toEqual({ nodes: [] });
    await api.file(name, { method: 'POST', body: '{"nodes":["edited"]}' });
    await api.file(name, { method: 'DELETE' });
    expect(touched.every(method => method === 'GET')).toBe(true);
  });
});
