import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkflowStore } from './workflowStore';
import { WorkflowEditors } from './workflowEditor';
import { WorkflowRuns } from './workflowRuns';
import { captureNativeWorkflowSession, validateWorkflowSession } from './workflowSession';
import type { WorkflowEditorSession } from './workflowContract';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-tabs-')); roots.push(root);
  const store = new WorkflowStore(() => root), scope = { projectId: 'p', canvasId: 'c', nodeId: 'n' };
  const runs = new WorkflowRuns(store, () => root);
  return { root, store, scope, runs, editors: new WorkflowEditors(store, runs) };
}
function session(): WorkflowEditorSession {
  return { version: 1, activePath: 'workflows/b/同名.json', tabs: ['a', 'b'].map((dir, index) => ({
    path: `workflows/${dir}/同名.json`, title: '同名', temporary: index === 1, modified: true,
    initialGraph: { nodes: [] }, graph: { nodes: [{ id: index + 1 }] }, view: { scale: 0.8, offset: [20, 30] },
  })) };
}
describe('ComfyUI page recovery', () => {
  it('backs up switch snapshots and unsaved graphs locally without changing the active document or source library', () => {
    const { store, scope } = setup(), saved = session(); store.saveSession(scope, saved);
    const before = fs.readFileSync(store.locations(scope).draftFile, 'utf8');
    store.archiveSession(scope, saved); store.archiveSession(scope, saved);
    const archive = path.join(store.directory(scope), 'session-backups');
    expect(fs.readdirSync(archive)).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(path.join(archive, fs.readdirSync(archive)[0]), 'utf8'))).toEqual(saved);
    const copies = path.join(store.locations(scope).savedWorkflows, '切换前自动保留');
    expect(fs.readdirSync(copies)).toHaveLength(2);
    expect(fs.readFileSync(store.locations(scope).draftFile, 'utf8')).toBe(before);
    expect(fs.existsSync(store.directory({ ...scope, nodeId: 'other' }))).toBe(false);
  });
  it('atomically stores all tab identities/order/active graph without losing concurrent task receipts', () => {
    const { store, scope } = setup(), saved = session();
    store.saveGraph(scope, { nodes: [{ id: 'legacy' }] });
    store.update(scope, doc => ({ ...doc, runs: [{ id: 'job', baseUrl: doc.baseUrl, promptId: 'receipt', state: 'running', outputs: [], createdAt: 1, updatedAt: 1 }] }));
    const result = store.saveSession(scope, saved);
    expect(result.editorSession).toEqual(saved);
    expect(result.graph).toEqual(saved.tabs[1].graph);
    expect(result.runs[0].promptId).toBe('receipt');
    expect(store.read({ ...scope, nodeId: 'other' }).editorSession).toBeUndefined();
    expect(store.read({ ...scope, canvasId: 'other' }).editorSession).toBeUndefined();
  });
  it('preserves the last valid file when a capture is incomplete, ambiguous or unsafe', () => {
    const { store, scope } = setup(); store.saveSession(scope, session());
    const file = store.locations(scope).draftFile, before = fs.readFileSync(file, 'utf8');
    for (const value of [{ ...session(), tabs: [] }, { ...session(), activePath: 'missing' },
      { ...session(), tabs: [session().tabs[0], session().tabs[0]] },
      { ...session(), tabs: [{ ...session().tabs[0], path: 'workflows/../escape.json' }] },
      { ...session(), tabs: [{ ...session().tabs[0], graph: {} }] }]) {
      expect(() => store.saveSession(scope, value)).toThrow(); expect(fs.readFileSync(file, 'utf8')).toBe(before);
    }
    expect(() => validateWorkflowSession({ ...session(), version: 2 })).toThrow();
  });
  it('imports into only the active closed tab and clones tabs without inheriting execution', () => {
    const { store, scope } = setup(); store.saveSession(scope, session());
    const imported = { nodes: [{ id: 99 }] }; store.saveGraph(scope, imported);
    expect(store.read(scope).editorSession?.tabs[1].graph).toEqual(imported);
    expect(store.read(scope).editorSession?.tabs[0].graph).toEqual(session().tabs[0].graph);
    const cloned = store.clone({ ...scope, nodeId: 'clone' }, scope);
    expect(cloned.editorSession).toEqual(store.read(scope).editorSession); expect(cloned.runs).toEqual([]);
  });
  it.each(['submitting', 'queued', 'running', 'recoverable'] as const)('reconciles %s jobs without opening an editor or reposting, even when completion arrives meanwhile', async state => {
    const { store, scope, runs, editors } = setup();
    store.update(scope, doc => ({ ...doc, runs: [{ id: 'job', baseUrl: doc.baseUrl, state, outputs: [], createdAt: 1, updatedAt: 1 }] }));
    const refresh = vi.spyOn(runs, 'refresh').mockImplementation(async () => { runs.patch(scope, 'job', { state: 'completed' }); });
    const open = vi.spyOn(editors, 'open');
    await Promise.all([editors.run(scope), editors.run(scope)]);
    expect(refresh).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled();
    expect(store.read(scope).runs).toHaveLength(1);
  });
  it('does not capture a partially switched tab or mistake a subgraph for the whole workflow', async () => {
    const graph = { nodes: [{ id: 'root' }] }, tab = { path: 'workflows/a.json', filename: 'a', isLoaded: true,
      isTemporary: true, isModified: true, activeState: graph, initialState: { nodes: [] }, changeTracker: { constructor: {} } };
    const app = { extensionManager: { workflow: { activeWorkflow: tab, openWorkflows: [tab], isBusy: false } },
      canvas: { ds: { scale: 1, offset: [0, 0] } }, pendingGraphLoads: new Set([1]),
      rootGraph: { serialize: () => graph }, graph: { serialize: () => ({ nodes: [{ id: 'subgraph' }] }) } };
    expect(await captureNativeWorkflowSession(app as never)).toBeNull();
    app.pendingGraphLoads.clear();
    expect((await captureNativeWorkflowSession(app as never))?.tabs[0].graph).toEqual(graph);
  });
});
