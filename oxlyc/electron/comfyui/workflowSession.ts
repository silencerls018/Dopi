import { c0Control } from '../shared/textCharacters';
import type { WorkflowEditorSession, WorkflowGraph, WorkflowTab } from './workflowContract';
import { validateWorkflowGraph } from './workflowStore';

export function validateWorkflowSession(value: unknown): WorkflowEditorSession {
  const session = value as WorkflowEditorSession;
  if (session?.version !== 1 || !Array.isArray(session.tabs) || !session.tabs.length || session.tabs.length > 100)
    throw new Error('工作流标签记录不完整或版本不支持，原记录已保留');
  const paths = new Set<string>();
  for (const tab of session.tabs) {
    if (!tab || typeof tab.path !== 'string' || !tab.path.startsWith('workflows/') || tab.path.length > 4096
      || tab.path.split('/').some(part => !part || part === '..' || part === '.') || tab.path.includes('\\') || c0Control.test(tab.path)
      || paths.has(tab.path) || typeof tab.title !== 'string' || tab.title.length > 4096
      || typeof tab.temporary !== 'boolean' || typeof tab.modified !== 'boolean')
      throw new Error('工作流标签记录无效，原记录已保留');
    paths.add(tab.path);
    validateWorkflowGraph(tab.graph); validateWorkflowGraph(tab.initialGraph);
    if (tab.view && (!Number.isFinite(tab.view.scale) || tab.view.scale <= 0 || !Array.isArray(tab.view.offset)
      || tab.view.offset.length !== 2 || !tab.view.offset.every(Number.isFinite))) throw new Error('工作流视图记录无效');
  }
  if (!paths.has(session.activePath)) throw new Error('未找到当前工作流标签，原记录已保留');
  if (Buffer.byteLength(JSON.stringify(session)) > 64 * 1024 * 1024) throw new Error('工作流标签总大小超过 64 MB，原记录已保留');
  return session;
}

// These functions run in the native ComfyUI renderer. Keep them self-contained:
// Electron executes their compiled function source, with no Node or module access.
type NativeWorkflow = {
  path: string; filename: string; size: number; lastModified: number;
  isTemporary: boolean; isModified: boolean; isLoaded: boolean;
  content: string | null; originalContent: string | null;
  activeState: WorkflowGraph | null; initialState: WorkflowGraph | null;
  load: () => Promise<NativeWorkflow>;
  changeTracker: null | {
    activeState: WorkflowGraph; initialState: WorkflowGraph;
    ds?: WorkflowTab['view']; constructor: { isLoadingGraph?: boolean; graphEqual?: (a: unknown, b: unknown) => boolean };
  };
};
type NativeApp = {
  rootGraph?: { serialize: () => WorkflowGraph }; graph: { serialize: () => WorkflowGraph };
  pendingGraphLoads?: Set<unknown>; canvas: { ds: { scale: number; offset: number[] } };
  extensionManager: {
    spinner?: boolean; queueSettings?: { mode: string };
    workflow: {
      activeWorkflow: NativeWorkflow | null; openWorkflows: NativeWorkflow[]; isBusy?: boolean;
      loadWorkflows: () => Promise<void>;
      syncWorkflows?: () => Promise<void>;
      getWorkflowByPath: (path: string) => NativeWorkflow | null;
      createTemporary: (name?: string, graph?: WorkflowGraph) => NativeWorkflow;
      closeWorkflow: (workflow: NativeWorkflow) => Promise<void>;
      attachWorkflow: (workflow: NativeWorkflow, index?: number) => void;
    };
  };
  loadGraphData: (graph: WorkflowGraph, clean: boolean, restore: boolean, workflow?: NativeWorkflow, options?: object) => Promise<unknown>;
};

export async function captureNativeWorkflowSession(app: NativeApp): Promise<WorkflowEditorSession | null> {
  const store = app.extensionManager?.workflow;
  if (!store || !Array.isArray(store.openWorkflows)) throw new Error('当前 ComfyUI 前端缺少标签管理接口，未覆盖已保存页面');
  const active = store.activeWorkflow, opened = [...store.openWorkflows];
  const busy = () => store.isBusy || app.pendingGraphLoads?.size || app.extensionManager.spinner
    || store.activeWorkflow?.changeTracker?.constructor.isLoadingGraph;
  if (busy() || !active || !opened.length || !opened.includes(active)) return null;
  const paths = opened.map(tab => tab.path).join('\n');
  // Native session restore can leave background tabs lazy. Load their JSON without activating them.
  for (const tab of opened) if (!tab.isLoaded) await tab.load();
  if (busy() || store.activeWorkflow !== active || paths !== store.openWorkflows.map(tab => tab.path).join('\n')) return null;
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const tabs = opened.map(tab => {
    const graph = tab === active ? (app.rootGraph || app.graph).serialize() : tab.activeState;
    if (!graph || !tab.initialState) throw new Error('工作流标签尚未完整载入，原记录已保留');
    const view = tab === active ? { scale: app.canvas.ds.scale, offset: Array.from(app.canvas.ds.offset).slice(0, 2) as [number, number] } : tab.changeTracker?.ds;
    const equal = tab.changeTracker?.constructor.graphEqual;
    return { path: tab.path, title: tab.filename, graph: copy(graph), initialGraph: copy(tab.initialState),
      temporary: tab.isTemporary, modified: equal ? !equal(graph, tab.initialState) : tab.isModified,
      ...(view ? { view: copy(view) } : {}) };
  });
  return { version: 1, tabs, activePath: active.path };
}

export async function restoreNativeWorkflowSession(app: NativeApp, session: WorkflowEditorSession): Promise<void> {
  const store = app.extensionManager?.workflow;
  if (!store || !['attachWorkflow', 'closeWorkflow', 'createTemporary', 'loadWorkflows', 'getWorkflowByPath'].every(key => typeof store[key as keyof typeof store] === 'function'))
    throw new Error('当前 ComfyUI 前端不支持标签恢复，已保留原页面记录');
  // Auto-queue is an execution policy, not part of a page snapshot. Never resume it on restoration.
  if (app.extensionManager.queueSettings) app.extensionManager.queueSettings.mode = 'disabled';
  await store.loadWorkflows();
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const sample = store.createTemporary('__oxlyc_restore__.json', { nodes: [] });
  const NativeWorkflow = sample.constructor as unknown as new (data: { path: string; modified: number; size: number }) => NativeWorkflow;
  await store.closeWorkflow(sample);
  // Remove only bootstrap tabs, never their saved files. The project snapshot is authoritative.
  for (const tab of [...store.openWorkflows]) await store.closeWorkflow(tab);
  store.activeWorkflow = null;
  const restored: NativeWorkflow[] = [];
  for (const [index, tab] of session.tabs.entries()) {
    const file = store.getWorkflowByPath(tab.path);
    const workflow = new NativeWorkflow({ path: tab.path, modified: file?.lastModified || Date.now(),
      size: tab.temporary || !file ? -1 : file.size });
    workflow.originalContent = JSON.stringify(tab.initialGraph); workflow.content = JSON.stringify(tab.graph);
    await workflow.load();
    if (!workflow.changeTracker) throw new Error('ComfyUI 标签未能载入，已保留原页面记录');
    workflow.changeTracker.initialState = copy(tab.initialGraph); workflow.changeTracker.activeState = copy(tab.graph);
    workflow.changeTracker.ds = tab.view ? copy(tab.view) : undefined; workflow.isModified = tab.modified;
    store.attachWorkflow(workflow, index); restored.push(workflow);
  }
  const selected = restored.find(tab => tab.path === session.activePath)!;
  const tab = session.tabs.find(tab => tab.path === session.activePath)!;
  const loaded = await app.loadGraphData(copy(tab.graph), true, true, selected, { deferWarnings: true });
  if (loaded === false || (store.activeWorkflow as NativeWorkflow | null)?.path !== session.activePath) throw new Error('ComfyUI 未能恢复选中标签，已保留原页面记录');
  // Native loadGraphData resets the baseline; retain the original dirty/saved distinction.
  selected.changeTracker!.initialState = copy(tab.initialGraph); selected.isModified = tab.modified;
}
