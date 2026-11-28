import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { PersonalWorkflowLibrary } from './workflowPersonalLibrary';
import { WorkflowLibrary } from './workflowLibrary';
import { handleWorkflowUserData } from './workflowUserData';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-personal-library-'));
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name: string, value: unknown = { nodes: [], extra: { preserved: true } }) => {
    const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); return file;
  };
  return { root, write, personal: new PersonalWorkflowLibrary(path.join(root, 'settings')) };
}
async function serve(root: string, library: WorkflowLibrary) {
  const server = http.createServer((req, res) => { void handleWorkflowUserData(root, req, res, library).catch(error => res.writeHead(500).end(error.message)); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { file: (name: string, init?: RequestInit) => fetch(base + '/userdata/' + encodeURIComponent(name), init),
    list: async () => (await fetch(base + '/userdata?dir=workflows&recurse=true&full_info=true')).json() as Promise<Array<{ path: string }>> };
}
describe('personal workflow library', () => {
  it('retains ten imports, natural filename order, duplicates and restart without touching originals', () => {
    const { root, write, personal } = fixture();
    const input = Array.from({ length: 10 }, (_, index) => write(`uploads/工作流${10 - index}.json`));
    const original = input.map(file => fs.readFileSync(file));
    expect(personal.import(input)).toHaveLength(10);
    expect(personal.list().files.map(file => file.name)).toEqual(Array.from({ length: 10 }, (_, index) => `工作流${index + 1}.json`));
    expect(personal.import(input)).toHaveLength(10); expect(personal.list().files).toHaveLength(10);
    expect(personal.import([write('other/工作流1.json', { nodes: [], extra: 'different' })])).toEqual(['工作流1 (2).json']);
    expect(new PersonalWorkflowLibrary(path.join(root, 'settings')).list().files).toHaveLength(11);
    input.forEach((file, index) => expect(fs.readFileSync(file)).toEqual(original[index]));
    expect(() => personal.read('../outside.json')).toThrow();
    expect(() => personal.import([write('uploads/good.json'), write('uploads/bad.json', { invalid: true })])).toThrow();
    expect(personal.list().files.some(file => file.name === 'good.json')).toBe(false);
  });
  it('shows the same ten templates beside each selected environment while edits and hidden items stay local', async () => {
    const { root, write, personal } = fixture();
    personal.import(Array.from({ length: 10 }, (_, index) => write(`uploads/工作流${index + 1}.json`)));
    write('disk C/environment.json'); write('disk E/environment.json');
    const api = async (project: string, drive: string) => serve(path.join(root, project), new WorkflowLibrary(path.join(root, project), [
      personal.source(), { directory: path.join(root, 'disk ' + drive), label: drive + '盘/已保存' },
    ]));
    const a = await api('project A', 'C'), b = await api('project B', 'E');
    for (const [service, drive, excluded] of [[a, 'C', 'E'], [b, 'E', 'C']] as const) {
      const names = (await service.list()).map(file => file.path);
      expect(names.filter(name => name.startsWith('我的工作流/'))).toHaveLength(10);
      expect(names.join()).toContain(drive + '盘'); expect(names.join()).not.toContain(excluded + '盘');
    }
    const name = 'workflows/我的工作流/工作流1.json', original = personal.read('工作流1.json');
    await a.file(name, { method: 'POST', body: JSON.stringify({ nodes: [], extra: 'local edit' }) });
    expect(await (await a.file(name)).json()).toHaveProperty('extra', 'local edit');
    expect(Buffer.from(await (await b.file(name)).arrayBuffer())).toEqual(original);
    await a.file(name, { method: 'DELETE' });
    expect((await a.file(name)).status).toBe(404); expect((await b.file(name)).status).toBe(200);
    expect(personal.read('工作流1.json')).toEqual(original);
    const switched = await api('project A', 'E');
    expect((await switched.list()).filter(file => file.path.startsWith('我的工作流/'))).toHaveLength(9);
    expect(personal.list().files).toHaveLength(10);
  });
  it('keeps personal templates available when a borrowed service has no workflow endpoint', async () => {
    const { root, write, personal } = fixture(); personal.import([write('uploads/test.json')]);
    const unavailable = http.createServer((_req, res) => res.writeHead(503).end());
    await new Promise<void>(resolve => unavailable.listen(0, '127.0.0.1', resolve));
    cleanup.push(() => unavailable.close());
    const library = new WorkflowLibrary(root, [personal.source()], `http://127.0.0.1:${(unavailable.address() as { port: number }).port}`);
    expect([...(await library.files()).keys()]).toEqual(['workflows/我的工作流/test.json']);
  });
});
