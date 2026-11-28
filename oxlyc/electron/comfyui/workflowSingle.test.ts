import { afterEach, expect, it, vi } from 'vitest';
import { installSingleWorkflow } from './workflowSingle';
import type { captureNativeWorkflowSession } from './workflowSession';

afterEach(() => vi.unstubAllGlobals());
it('coalesces duplicate native file opens before checkpointing and importing', async () => {
  let release!: () => void;
  const checkpoint = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn(async () => { await checkpoint; return { ok: true }; });
  vi.stubGlobal('fetch', request);
  const old = { path: 'workflows/old.json' }, current = { path: 'workflows/new.json' };
  const store = { activeWorkflow: old, openWorkflows: [old], closeWorkflow: vi.fn(), syncWorkflows: vi.fn() };
  const load = vi.fn(async () => { store.activeWorkflow = current; store.openWorkflows.push(current); });
  const app = { extensionManager: { workflow: store }, loadGraphData: load } as unknown as Parameters<typeof captureNativeWorkflowSession>[0];
  const capture = vi.fn(async () => ({ version: 1, tabs: [], activePath: old.path })) as unknown as typeof captureNativeWorkflowSession;
  installSingleWorkflow(app, capture);
  const graph = { nodes: [] };
  const first = app.loadGraphData(graph, true, false), second = app.loadGraphData(structuredClone(graph), true, false);
  await Promise.resolve(); expect(request).toHaveBeenCalledTimes(1);
  release(); await Promise.all([first, second]);
  expect(load).toHaveBeenCalledTimes(1); expect(store.closeWorkflow).toHaveBeenCalledTimes(1);
  expect(store.closeWorkflow).toHaveBeenCalledWith(old); expect(store.syncWorkflows).toHaveBeenCalledTimes(1);
});
