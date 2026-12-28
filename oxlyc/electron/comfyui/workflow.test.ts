import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WorkflowStore, normalizeWorkflowServer } from './workflowStore';
import { WorkflowRuns } from './workflowRuns';
import { WorkflowEditors } from './workflowEditor';
import { createWorkflowProxy } from './workflowProxy';
import { collectWorkflowOutputs } from './workflowOutputs';
import type { WorkflowScope } from './workflowContract';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0).reverse()) fn(); });
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-comfy-contract-'));
  for (const id of ['a', 'b']) fs.mkdirSync(path.join(root, id));
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const resolve = (id: string) => ['a', 'b'].includes(id) ? path.join(root, id) : null;
  const store = new WorkflowStore(resolve), runs = new WorkflowRuns(store, resolve);
  const scope: WorkflowScope = { projectId: 'a', canvasId: 'canvas-1', nodeId: 'same-node' };
  return { root, store, runs, scope };
}
async function backend(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
const json = (res: http.ServerResponse, value: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
describe('project-owned ComfyUI workflows', () => {
  it('checkpoints cached drafts while submissions are disabled, and refuses offline jobs without restarting', async () => {
    const { store, runs, scope } = setup(); const writes: string[] = [];
    const base = await backend((req, res) => { writes.push(req.url!); json(res, {}); });
    store.update(scope, doc => ({ ...doc, baseUrl: base }));
    let canSubmit = false;
    const start = vi.fn(async () => ({ baseUrl: base, online: true, canStart: false, message: 'ready' }));
    const proxy = await createWorkflowProxy(scope, store, runs, undefined, () => canSubmit, {
      read: async () => ({ baseUrl: base, online: false, canStart: true, message: 'stopped' }), start,
    }); cleanup.push(proxy.close);
    const graph = { nodes: [{ id: 1, type: 'Mock' }] }, name = 'workflows/草稿.json';
    const session = { version: 1, activePath: name, tabs: [{ path: name, title: '草稿', graph, initialGraph: graph, temporary: true, modified: true }] };
    const saved = await fetch(proxy.origin + '/oxlyc/session-checkpoint', { method: 'POST', body: JSON.stringify(session) });
    expect(saved.status).toBe(200);
    expect(fs.readdirSync(path.join(store.directory(scope), 'session-backups'))).toHaveLength(1);
    const submit = () => fetch(proxy.origin + '/prompt', { method: 'POST', body: JSON.stringify({ prompt: { '1': { class_type: 'Mock', inputs: {} } } }) });
    expect((await submit()).status).toBe(409); canSubmit = true;
    expect((await submit()).status).toBe(503); expect(start).not.toHaveBeenCalled();
    expect(writes).toEqual([]); expect(store.read(scope).runs).toEqual([]);
    expect((await fetch(proxy.origin + '/oxlyc/start-service', { method: 'POST' })).status).toBe(200);
    expect(start).toHaveBeenCalledOnce(); expect(writes).toEqual([]);
  });
  it('isolates same node ids across projects and canvases; rejects stale saves without data loss', () => {
    const { store, scope } = setup();
    const saved = store.saveGraph(scope, { nodes: [{ id: 1, type: 'EmptyImage' }], version: 0.4 }, 0);
    expect(store.read({ ...scope, projectId: 'b' }).graph).toBeNull();
    expect(store.read({ ...scope, canvasId: 'other' }).graph).toBeNull();
    expect(() => store.saveGraph(scope, { nodes: [] }, 0)).toThrow('已更新');
    expect(store.read(scope).graph).toEqual(saved.graph);
    const location = store.locations(scope);
    expect(fs.existsSync(location.draftFile)).toBe(true);
    expect(location.savedWorkflows).toBe(path.join(location.directory, 'userdata', 'workflows'));
    const before = location.directory;
    store.update(scope, doc => ({ ...doc, baseUrl: 'http://127.0.0.1:9999' }));
    expect(store.locations(scope).directory).toBe(before);
    expect(store.locations({ ...scope, projectId: 'b' }).directory).not.toBe(before);
    expect(() => store.read({ ...scope, projectId: '../a' })).toThrow('项目不存在');
    expect(() => normalizeWorkflowServer('file:///etc/passwd')).toThrow();
    expect(() => normalizeWorkflowServer('http://user:secret@localhost')).toThrow();
  });
  it('keeps active media and text outputs, deduplicates descriptors, rejects traversal', () => {
    const outputs = collectWorkflowOutputs({ '1': { images: [{ filename: 'a.png' }, { filename: 'b.png' }],
      gifs: [{ filename: 'v.mp4' }], audio: [{ filename: 'sound.wav' }], models: [{ filename: 'mesh.glb' }], text: ['hello'],
      duplicate: [{ filename: 'a.png' }], bad: [{ filename: '../other.png' }, { filename: 'bad.png', subfolder: '..' }] } });
    expect(outputs.map(output => output.kind)).toEqual(['image', 'image', 'video', 'audio', 'text']);
  });
  it('retains an archived mesh when refreshing other outputs of a previous run', async () => {
    const { store, runs, scope } = setup();
    const base = await backend((_req, res) => json(res, { done: { outputs: { '1': { text: ['recovered'] } } } }));
    const archived = { id: 'old', nodeId: '2', kind: 'model3d' as const, url: 'oxlyc-local://a/mesh.glb' };
    store.update(scope, doc => ({ ...doc, baseUrl: base, runs: [{ id: 'older', promptId: 'done', baseUrl: base,
      state: 'recoverable', createdAt: 1, updatedAt: 2, outputs: [archived] }] }));
    await runs.refresh(scope);
    expect(store.read(scope).runs[0].outputs).toEqual([expect.objectContaining({ text: 'recovered' }), archived]);
  });
  it('copies workflow drafts independently without inheriting runs or overwriting an edited target', () => {
    const { store, scope } = setup();
    store.saveGraph(scope, { nodes: [{ id: 1, title: 'source' }] });
    store.update(scope, doc => ({ ...doc, serviceRoot: '/fixture/original-environment', runs: [{ id: 'old-run', baseUrl: doc.baseUrl, state: 'completed', createdAt: 1, updatedAt: 1, outputs: [] }] }));
    const target = { ...scope, projectId: 'b', nodeId: 'copy' };
    const copied = store.clone(target, scope);
    expect(copied.graph?.nodes).toEqual([{ id: 1, title: 'source' }]);
    expect(copied.runs).toEqual([]);
    expect(copied.serviceRoot).toBe('/fixture/original-environment');
    store.saveGraph(target, { nodes: [{ id: 2, title: 'edited' }] });
    store.clone(target, scope);
    expect(store.read(target).graph?.nodes).toEqual([{ id: 2, title: 'edited' }]);
    expect(store.read(scope).graph?.nodes).toEqual([{ id: 1, title: 'source' }]);
  });
  it('routes editor settings and workflow files to the project, never the borrowed runtime', async () => {
    const { store, runs, scope } = setup(); const touched: string[] = [];
    const base = await backend((req, res) => { touched.push(req.url!); json(res, {}); });
    store.update(scope, doc => ({ ...doc, baseUrl: base }));
    const a = await createWorkflowProxy(scope, store, runs); cleanup.push(a.close);
    const b = await createWorkflowProxy({ ...scope, projectId: 'b' }, store, runs); cleanup.push(b.close);
    await fetch(a.origin + '/api/settings', { method: 'POST', body: JSON.stringify({ language: 'test' }) });
    expect(await (await fetch(a.origin + '/settings')).json()).toMatchObject({ language: 'test' });
    expect(await (await fetch(b.origin + '/settings')).json()).not.toHaveProperty('language');
    const file = '/api/userdata/' + encodeURIComponent('workflows/test.json');
    expect((await fetch(a.origin + file, { method: 'POST', body: '{"nodes":[]}' })).status).toBe(200);
    expect(await (await fetch(a.origin + file)).text()).toBe('{"nodes":[]}');
    expect((await fetch(b.origin + file)).status).toBe(404);
    expect((await fetch(a.origin + '/api/userdata/' + encodeURIComponent('../escape'), { method: 'POST', body: 'bad' })).status).toBe(500);
    expect((await fetch(a.origin + '/settings', { method: 'POST', headers: { origin: 'https://other.example' }, body: '{}' })).status).toBe(403);
    expect(touched).toEqual([]);
  });
  it('does not expose other clients queue/history or allow global cancellation', async () => {
    const { store, runs, scope } = setup(); const writes: string[] = [];
    const base = await backend((req, res) => {
      if (req.method === 'POST') writes.push(req.url!);
      if (req.url === '/queue') json(res, { queue_running: [[0, 'foreign']], queue_pending: [[1, 'owned']] });
      else if (req.url === '/history/owned') json(res, { owned: { outputs: {} } }); else json(res, {});
    });
    store.update(scope, doc => ({ ...doc, baseUrl: base, runs: [{ id: 'run', promptId: 'owned', baseUrl: base, state: 'queued', createdAt: 0, updatedAt: 0, outputs: [] }] }));
    const proxy = await createWorkflowProxy(scope, store, runs); cleanup.push(proxy.close);
    expect(await (await fetch(proxy.origin + '/queue')).json()).toEqual({ queue_running: [], queue_pending: [[1, 'owned']] });
    expect(Object.keys(await (await fetch(proxy.origin + '/history')).json())).toEqual(['owned']);
    expect((await fetch(proxy.origin + '/interrupt', { method: 'POST', body: JSON.stringify({ prompt_id: 'foreign' }) })).status).toBe(403);
    expect((await fetch(proxy.origin + '/queue', { method: 'POST', body: '{"clear":true}' })).status).toBe(403);
    expect((await fetch(proxy.origin + '/api/jobs/foreign')).status).toBe(404);
    expect((await fetch(proxy.origin + '/api/jobs/cancel', { method: 'POST', body: '{"job_ids":["foreign"]}' })).status).toBe(403);
    expect(writes).toEqual([]);
  });
  it('blocks automatic submissions during page restoration without creating a run or sending a request', async () => {
    const { store, runs, scope } = setup(); const writes: string[] = [];
    const base = await backend((req, res) => { writes.push(req.url!); json(res, { prompt_id: 'explicit-job' }); });
    store.update(scope, doc => ({ ...doc, baseUrl: base }));
    let ready = false;
    const proxy = await createWorkflowProxy(scope, store, runs, undefined, () => ready); cleanup.push(proxy.close);
    const request = () => fetch(proxy.origin + '/prompt', { method: 'POST', body: JSON.stringify({ prompt: { '1': { class_type: 'Mock', inputs: {} } } }) });
    expect((await request()).status).toBe(409);
    expect(store.read(scope).runs).toEqual([]); expect(writes).toEqual([]);
    ready = true; expect((await request()).status).toBe(200);
    expect(writes).toEqual(['/prompt']); expect(store.read(scope).runs).toHaveLength(1);
  });
  it('uses atomic cancellation by owned job id and never the global interrupt endpoint', async () => {
    const { store, runs, scope } = setup(); const writes: string[] = [];
    const base = await backend((req, res) => {
      if (req.method === 'POST') { writes.push(req.url!); json(res, { cancelled: true }); }
      else if (req.url === '/queue') json(res, { queue_running: [[1, 'other-client']], queue_pending: [] });
      else json(res, {});
    });
    store.update(scope, doc => ({ ...doc, baseUrl: base, runs: [{ id: 'run', promptId: 'owned', baseUrl: base, state: 'running', createdAt: 0, updatedAt: 0, outputs: [] }] }));
    await runs.cancel(scope, 'run');
    expect(writes).toEqual(['/api/jobs/owned/cancel']);
    expect(store.read(scope).runs[0].state).toBe('cancelled');
  });
  it('recovers a lost submission response by identity without submitting a second generation', async () => {
    const { store, runs, scope } = setup(); let submitted: { extra_data?: Record<string, unknown> } | null = null; let count = 0;
    const base = await backend(async (req, res) => {
      if (req.url === '/prompt') {
        let body = ''; for await (const chunk of req) body += chunk;
        submitted = JSON.parse(body); count++; req.socket.destroy(); return;
      }
      const entry = [0, 'receipt-1', {}, submitted?.extra_data];
      if (req.url === '/queue') json(res, { queue_running: [], queue_pending: [] });
      else json(res, { 'receipt-1': { prompt: entry, status: { status_str: 'success' }, outputs: { '1': { text: ['recovered'] } } } });
    });
    store.update(scope, doc => ({ ...doc, baseUrl: base }));
    await expect(runs.submit(scope, { prompt: { '1': { class_type: 'Example', inputs: {} } } })).rejects.toThrow();
    expect(store.read(scope).runs[0].state).toBe('recoverable');
    await runs.refresh(scope);
    expect(store.read(scope).runs[0]).toMatchObject({ state: 'completed', promptId: 'receipt-1', outputs: [{ text: 'recovered' }] });
    expect(count).toBe(1);
  });
  it('preserves an old missing receipt without letting it permanently block an explicit canvas Run', async () => {
    const { store, runs, scope } = setup(); let posts = 0;
    const base = await backend((req, res) => {
      if (req.method === 'POST') { posts++; json(res, { prompt_id: 'new-job' }); }
      else if (req.url === '/queue') json(res, { queue_running: [], queue_pending: [] });
      else json(res, {});
    });
    store.update(scope, doc => ({ ...doc, baseUrl: base, runs: [
      { id: 'completed-later', promptId: 'done', baseUrl: base, state: 'completed', createdAt: 2, updatedAt: 2, outputs: [{ id: 'text', nodeId: '1', kind: 'text', text: 'keep result' }] },
      { id: 'lost-receipt', baseUrl: base, state: 'recoverable', createdAt: 1, updatedAt: 1, outputs: [] },
    ] }));
    const editors = new WorkflowEditors(store, runs);
    const open = vi.spyOn(editors, 'open').mockResolvedValue({ visible: true, capture: async () => {}, win: { isDestroyed: () => false, close: () => {}, webContents: {
      executeJavaScript: async () => { await runs.submit(scope, { prompt: { '1': { class_type: 'Mock', inputs: {} } } }); return true; },
    } } } as never);
    await runs.refresh(scope); expect(posts).toBe(0);
    expect(store.read(scope).runs.find(run => run.id === 'lost-receipt')?.state).toBe('not_found');
    await Promise.all([editors.run(scope), editors.run(scope)]);
    expect(open).toHaveBeenCalledTimes(1); expect(posts).toBe(1);
    expect(store.read(scope).runs).toHaveLength(3);
    expect(store.read(scope).runs.find(run => run.id === 'completed-later')?.outputs[0].text).toBe('keep result');
  });
  it('does not release a recent missing submission or an unreachable/malformed queue', async () => {
    const { store, runs, scope } = setup(); let mode = 'empty';
    const base = await backend((req, res) => {
      if (mode === 'offline') { res.writeHead(503).end('{}'); return; }
      json(res, req.url === '/queue' && mode !== 'malformed' ? { queue_running: [], queue_pending: [] } : {});
    });
    store.update(scope, doc => ({ ...doc, baseUrl: base, runs: [{ id: 'recent', baseUrl: base, state: 'recoverable', createdAt: Date.now(), updatedAt: 1, outputs: [] }] }));
    const editors = new WorkflowEditors(store, runs), open = vi.spyOn(editors, 'open');
    await editors.run(scope); expect(store.read(scope).runs[0].state).toBe('recoverable');
    runs.patch(scope, 'recent', { createdAt: 1 });
    for (mode of ['offline', 'malformed']) {
      await editors.run(scope); expect(store.read(scope).runs[0].state).toBe('recoverable');
    }
    expect(open).not.toHaveBeenCalled();
  });
  it('rechecks missing historical ids before a new Run and blocks when the original job reappears', async () => {
    const { store, runs, scope } = setup(); let appears = false;
    const base = await backend((req, res) => json(res, req.url === '/queue'
      ? { queue_running: appears ? [[0, 'old-prompt']] : [], queue_pending: [] } : {}));
    store.update(scope, doc => ({ ...doc, baseUrl: base, runs: [{ id: 'old', promptId: 'old-prompt', baseUrl: base, state: 'recoverable', createdAt: 1, updatedAt: 1, outputs: [] }] }));
    await runs.refresh(scope); expect(store.read(scope).runs[0].state).toBe('not_found');
    appears = true;
    const editors = new WorkflowEditors(store, runs), open = vi.spyOn(editors, 'open');
    await editors.run(scope);
    expect(store.read(scope).runs[0].state).toBe('running'); expect(open).not.toHaveBeenCalled();
  });
});
