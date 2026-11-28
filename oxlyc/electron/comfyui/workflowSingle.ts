import type { captureNativeWorkflowSession } from './workflowSession';

// Adapter over the native loader/store: switching graphs still runs native extension hooks and importers.
// It is installed only after restoration; legacy multi-tab nodes keep their original behavior.
export function installSingleWorkflow(app: Parameters<typeof captureNativeWorkflowSession>[0] & { __oxlycSingle?: boolean }, capture: typeof captureNativeWorkflowSession): void {
  if (app.__oxlycSingle) return;
  const store = app.extensionManager.workflow, load = app.loadGraphData.bind(app);
  let nested = false;
  const pending = new Map<string, Promise<unknown>>();
  const switchGraph: typeof app.loadGraphData = async (...args) => {
    // The API JSON importer re-enters loadGraphData with the converted editor graph.
    if (nested) return load(...args);
    const before = await capture(app);
    if (!before) throw new Error('工作流仍在载入，请稍后切换；当前草稿已保留');
    const response = await fetch('/oxlyc/session-checkpoint', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(before) });
    if (!response.ok) throw new Error('切换前保存草稿失败，未关闭当前工作流');
    nested = true;
    try {
      const result = await load(...args);
      if (result === false) return result;
      const active = store.activeWorkflow;
      if (active) for (const tab of [...store.openWorkflows]) if (tab !== active) await store.closeWorkflow(tab);
      // Refresh the native library so automatically retained drafts can be opened immediately.
      await (store.syncWorkflows ? store.syncWorkflows() : store.loadWorkflows());
      return result;
    } finally { nested = false; }
  };
  app.loadGraphData = (...args) => {
    // Native sidebar double-clicks can request the same file twice while its importer awaits
    // node metadata. Coalesce the entire switch, including checkpoint and tab cleanup.
    const key = JSON.stringify([args[0], args[3]?.path]);
    const previous = pending.get(key); if (previous) return previous;
    const operation = switchGraph(...args).finally(() => { pending.delete(key); });
    pending.set(key, operation); return operation;
  };
  app.__oxlycSingle = true;
}
