import { invalidFilenameCharacters } from '../shared/textCharacters'
import { uiText } from '../i18n/uiText'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getSettingsRoot } from '../settings/settingsRoot';
import { writeJsonFileAtomic } from '../jsonFile';
import { PersonalWorkflowLibrary } from './workflowPersonalLibrary';
import { projectDirById } from '../projects/repository';
import { WorkflowStore, normalizeWorkflowServer, scopeKey, validateWorkflowGraph } from './workflowStore';
import { comfyJson, WorkflowRuns } from './workflowRuns';
import { WorkflowEditors, registerWorkflowEditorQuit } from './workflowEditor';
import type { WorkflowScope } from './workflowContract';
import type { ComfyStats } from './workflowProtocol';
import { broadcastAssetsUpdated } from '../assets/assetEvents';
import { registerComfyRuntimeIpc } from './runtimeIpc';
import { WorkflowServiceHealth, type WorkflowServiceState } from './workflowService';

export function registerComfyuiWorkflowIpc(canQuit?: () => boolean): void {
  const store = new WorkflowStore(projectDirById);
  const runs = new WorkflowRuns(store, projectDirById);
  const personal = new PersonalWorkflowLibrary(getSettingsRoot());
  const health = new WorkflowServiceHealth();
  const editors: WorkflowEditors = new WorkflowEditors(store, runs, async baseUrl => [personal.source(), ...await manager.workflowSources(baseUrl)], undefined,
    scope => ({ read: force => serviceState(scope, force), start: () => startService(scope) }));
  const active = new Map<string, WorkflowScope>();
  const manager = registerComfyRuntimeIpc(async baseUrl => {
    await editors.captureForServer(baseUrl);
    for (const scope of active.values()) {
      if (store.read(scope).runs.some(run => run.baseUrl === baseUrl && ['running', 'queued', 'submitting'].includes(run.state))) await runs.refresh(scope);
    }
  }, (baseUrl, promptIds) => {
    health.invalidate(baseUrl);
    for (const scope of active.values()) {
      const affected = (run: { baseUrl: string; promptId?: string }) => run.baseUrl === baseUrl && Boolean(run.promptId && promptIds.includes(run.promptId));
      if (!store.read(scope).runs.some(affected)) continue;
      store.update(scope, doc => ({ ...doc, runs: doc.runs.map(run => affected(run) ? { ...run, state: 'cancelled' as const, error: 'ComfyUI 服务已由用户停止', updatedAt: Date.now() } : run) }));
    }
  });
  registerWorkflowEditorQuit(editors, canQuit, () => manager.shutdown(async baseUrl => {
    // Retrieve completed results before shutdown destroys the backend's in-memory history.
    for (const scope of active.values()) {
      if (store.read(scope).runs.some(run => run.baseUrl === baseUrl && ['submitting', 'queued', 'running', 'recoverable'].includes(run.state))) {
        await runs.refresh(scope);
      }
    }
  }, baseUrl => {
    for (const scope of active.values()) {
      const pending = (run: { baseUrl: string; state: string }) => run.baseUrl === baseUrl && ['submitting', 'queued', 'running', 'recoverable'].includes(run.state);
      if (store.read(scope).runs.some(pending)) store.update(scope, doc => ({ ...doc, runs: doc.runs.map(run => pending(run)
        ? { ...run, state: 'cancelled' as const, error: '退出 Dopi 时已停止本机 ComfyUI，任务未自动重跑', updatedAt: Date.now() } : run) }));
    }
  }));
  const serviceState = async (scope: WorkflowScope, force = false): Promise<WorkflowServiceState> => {
    const document = store.read(scope), baseUrl = document.baseUrl;
    const stats = await health.read(baseUrl, force);
    const verified = stats && manager.verifiedService(baseUrl, stats.argv);
    const wrongEnvironment = Boolean(stats && document.serviceRoot && verified?.root !== document.serviceRoot);
    const online = Boolean(stats && !wrongEnvironment);
    return { baseUrl, online, canStart: !stats && Boolean(manager.knownService(baseUrl, document.serviceRoot)),
      message: online ? uiText('serviceRunning') : wrongEnvironment ? uiText('anotherEnvironmentUsesThisAddressChooseAnotherIn')
        : uiText('serviceStoppedOrDisconnectedCachedPagesCanBe') };
  };
  const startService = async (scope: WorkflowScope): Promise<WorkflowServiceState> => {
    const document = store.read(scope);
    if ((await serviceState(scope, true)).online) return serviceState(scope);
    const baseUrl = await manager.resumeKnownService(document.baseUrl, document.serviceRoot);
    if (!baseUrl) throw new Error(manager.state().phase === 'failed' ? manager.state().message : '无法唯一确定此节点使用的环境，请在“本机环境”中选择并启动。');
    if (baseUrl !== document.baseUrl) {
      const visible = editors.isOpen(scope);
      await editors.detach(scope);
      store.update(scope, doc => ({ ...doc, baseUrl }));
      if (visible) await editors.open(scope);
    }
    health.invalidate(baseUrl);
    const stats = await health.read(baseUrl, true), serviceRoot = stats && manager.verifiedService(baseUrl, stats.argv)?.root;
    if (serviceRoot && serviceRoot !== document.serviceRoot) store.update(scope, doc => ({ ...doc, serviceRoot }));
    return serviceState(scope, true);
  };
  const snapshot = async (scope: WorkflowScope) => {
    const { editorSession, ...document } = store.read(scope);
    return { ...document, service: await serviceState(scope), previewUrl: store.previewUrl(scope, document.previewVersion), editorOpen: editors.isOpen(scope), editorSession: editorSession && { version: editorSession.version,
      activePath: editorSession.activePath, tabs: editorSession.tabs.map(({ path, title }) => ({ path, title })) } };
  };
  const touch = (scope: WorkflowScope) => { scopeKey(scope); store.directory(scope); active.set(scopeKey(scope), scope); };
  const handle = <T>(name: string, action: (scope: WorkflowScope, argument: T) => unknown) =>
    ipcMain.handle('oxlyc:comfyui-workflow:' + name, (_event, scope: WorkflowScope, argument: unknown) => { touch(scope); return action(scope, argument as T); });
  handle('read', snapshot);
  handle('storage', async scope => ({ ...store.locations(scope), libraries: await manager.workflowSources(store.read(scope).baseUrl) }));
  handle('reveal-storage', async scope => {
    await editors.capture(scope);
    const location = store.locations(scope);
    fs.mkdirSync(location.savedWorkflows, { recursive: true });
    const error = await shell.openPath(location.directory);
    if (error) throw new Error('无法打开工作流文件夹：' + error);
  });
  handle('clone', async (scope, source: WorkflowScope) => {
    await editors.capture(source); store.clone(scope, source); return snapshot(scope);
  });
  handle('connect', async (scope, value: string) => {
    const baseUrl = normalizeWorkflowServer(value);
    if (store.read(scope).baseUrl !== baseUrl) await editors.release(scope);
    const [stats, nodes] = await Promise.all([comfyJson<ComfyStats>(baseUrl, '/system_stats'), comfyJson(baseUrl, '/object_info')]);
    if (!stats.system || !nodes || !Object.keys(nodes).length) throw new Error('此地址不是可用的 ComfyUI 服务');
    const serviceRoot = manager.verifiedService(baseUrl, stats.system.argv || [])?.root;
    if (store.read(scope).serviceRoot && store.read(scope).serviceRoot !== serviceRoot) await editors.release(scope);
    store.update(scope, doc => ({ ...doc, baseUrl, serviceRoot }));
    health.invalidate(baseUrl);
    manager.rememberWorkflowServer(baseUrl);
    await manager.claimService(baseUrl);
    return { version: String(stats.system.comfyui_version || ''), nodeCount: Object.keys(nodes).length };
  });
  const prepare = async (scope: WorkflowScope, operation: 'open' | 'run' = 'open') => {
    const document = store.read(scope);
    const baseUrl = !document.updatedAt ? manager.preferredWorkflowServer() || document.baseUrl : document.baseUrl;
    // Only a brand-new unbound node inherits the chosen environment. Existing nodes remain pinned.
    if (baseUrl !== document.baseUrl) store.update(scope, doc => ({ ...doc, baseUrl }));
    const stats = await health.read(baseUrl, operation === 'run');
    if (!stats) return operation === 'open' && editors.hasEditor(scope);
    const serviceRoot = manager.verifiedService(baseUrl, stats.argv)?.root;
    if (document.serviceRoot && document.serviceRoot !== serviceRoot) return operation === 'open' && editors.hasEditor(scope);
    if (serviceRoot && !document.serviceRoot) store.update(scope, doc => ({ ...doc, serviceRoot }));
    await manager.claimService(baseUrl);
    return true;
  };
  handle('prepare', prepare);
  handle('start-service', async scope => { await startService(scope); return snapshot(scope); });
  handle('warm', async scope => {
    if (!editors.hasEditor(scope) && await prepare(scope)) await editors.warm(scope);
  });
  handle('detach', scope => editors.detach(scope));
  handle('open', async scope => {
    if (!await prepare(scope)) throw new Error('服务已停止且没有缓存页面，请先在环境设置中启动服务。');
    await editors.open(scope); return snapshot(scope);
  });
  handle('run', async scope => {
    if (!await prepare(scope, 'run')) throw new Error('服务已停止或连接不可用，请先启动服务。任务未提交。');
    await editors.run(scope); await runs.refresh(scope); return snapshot(scope);
  });
  handle('cancel', async (scope, runId: string) => { await runs.cancel(scope, runId); return snapshot(scope); });
  handle('refresh', async scope => { await editors.capture(scope); await runs.refresh(scope); return snapshot(scope); });
  handle('import', async scope => {
    const result = await dialog.showOpenDialog({ title: uiText('importToMyWorkflowsMultipleSelection'), filters: [{ name: uiText('comfyuiWorkflow'), extensions: ['json'] }], properties: ['openFile', 'multiSelections'] });
    if (result.canceled || !result.filePaths.length) return snapshot(scope);
    const importedFiles = personal.import(result.filePaths);
    if (importedFiles.length === 1) await editors.useTemplate(scope, validateWorkflowGraph(JSON.parse(personal.read(importedFiles[0]).toString('utf8').replace(/^\uFEFF/, ''))), importedFiles[0]);
    await editors.refreshLibraries();
    return { ...await snapshot(scope), importedFiles };
  });
  handle('personal-library', () => personal.list());
  handle('reveal-personal-library', async () => {
    personal.source(); const error = await shell.openPath(personal.directory);
    if (error) throw new Error('无法打开个人工作流文件夹：' + error);
  });
  handle('use-personal-workflow', async (scope, name: string) => {
    const graph = validateWorkflowGraph(JSON.parse(personal.read(name).toString('utf8').replace(/^\uFEFF/, '')));
    await editors.useTemplate(scope, graph, name); return snapshot(scope);
  });
  handle('export-personal-workflow', async (_scope, name: string) => {
    const bytes = personal.read(name);
    const result = await dialog.showSaveDialog({ title: uiText('downloadAPersonalWorkflow'), defaultPath: name, filters: [{ name: uiText('comfyuiWorkflow'), extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    fs.writeFileSync(result.filePath, bytes); return true;
  });
  handle('export', async scope => {
    await editors.capture(scope);
    const document = store.read(scope), graph = document.graph;
    if (!graph) throw new Error('尚未创建工作流');
    const title = document.editorSession?.tabs.find(tab => tab.path === document.editorSession?.activePath)?.title || 'workflow';
    const filename = path.basename(title.replace(invalidFilenameCharacters, '_')).replace(/\.json$/i, '') + '.json';
    const result = await dialog.showSaveDialog({ title: uiText('exportCurrentWorkflow'), defaultPath: filename, filters: [{ name: uiText('comfyuiWorkflow'), extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    writeJsonFileAtomic(result.filePath, graph); return true;
  });
  // A closed/offscreen canvas card cannot own job completion. Keep receipts and outputs in the main process.
  let polling = false;
  const lastChecked = new Map<string, number>();
  const timer = setInterval(() => {
    if (polling) return;
    polling = true;
    void Promise.allSettled([...active.values()].map(async scope => {
      if (!projectDirById(scope.projectId)) { active.delete(scopeKey(scope)); return; }
      const before = store.read(scope);
      const pending = before.runs.some(run => ['submitting', 'queued', 'running'].includes(run.state));
      const recoverable = before.runs.some(run => run.state === 'recoverable' || run.outputs.some(output => output.error));
      if (!pending && !recoverable) {
        if (!editors.hasEditor(scope)) { active.delete(scopeKey(scope)); lastChecked.delete(scopeKey(scope)); }
        return;
      }
      if (!pending && Date.now() - (lastChecked.get(scopeKey(scope)) || 0) < 15_000) return;
      lastChecked.set(scopeKey(scope), Date.now());
      await runs.refresh(scope);
      const after = store.read(scope);
      if (after.runs.flatMap(run => run.outputs).filter(output => output.url).length > before.runs.flatMap(run => run.outputs).filter(output => output.url).length)
        broadcastAssetsUpdated(scope.projectId);
      if (after.revision !== before.revision) for (const win of BrowserWindow.getAllWindows())
        if (!win.isDestroyed()) win.webContents.send('oxlyc:comfyui-workflow:changed', { scope, revision: after.revision });
    })).finally(() => { polling = false; });
  }, 2000);
  timer.unref();
}
