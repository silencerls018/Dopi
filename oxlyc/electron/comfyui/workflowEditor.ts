import { uiText } from '../i18n/uiText'
import { app, BrowserWindow, dialog } from 'electron';
import type { WorkflowGraph, WorkflowScope } from './workflowContract';
import { scopeKey, WorkflowStore } from './workflowStore';
import { WorkflowRuns } from './workflowRuns';
import { createWorkflowProxy } from './workflowProxy';
import type { WorkflowLibrarySource } from './workflowLibrary';
import { captureNativeWorkflowSession, restoreNativeWorkflowSession, validateWorkflowSession } from './workflowSession';
import { installSingleWorkflow } from './workflowSingle';
import { captureWorkflowPreview } from './workflowPreview';
import { renderWorkflowServiceStatus, type WorkflowServiceAccess } from './workflowService';
import { applyToolWindowIdentity } from '../window/toolWindowIdentity';

const EMPTY_GRAPH = { last_node_id: 0, last_link_id: 0, nodes: [], links: [], groups: [], config: {}, extra: {}, version: 0.4 };
async function loadEditorGraph(win: BrowserWindow, graph: WorkflowGraph): Promise<void> {
  // New frontends return a reactive Workflow object. Await it inside the renderer;
  // only the command's completion may cross Electron's structured-clone boundary.
  await win.webContents.executeJavaScript(`(async () => {
    const result = await window.app.loadGraphData(${JSON.stringify(graph)}, true, false);
    if (result === false) throw new Error('ComfyUI 前端未能加载工作流，请检查节点和工作流格式');
  })()`);
}
type Editor = {
  baseUrl: string;
  win: BrowserWindow; ready: Promise<void>; capture: (required?: boolean) => Promise<void>; settle: () => Promise<void>; resumeSubmissions: () => void;
  proxy: Awaited<ReturnType<typeof createWorkflowProxy>>; loading: boolean; serialized: string;
  visible: boolean; hiddenAt?: number; settling?: Promise<void>; parking?: Promise<void>; evicting?: Promise<void>; expiry?: ReturnType<typeof setTimeout>;
  updateService?: () => Promise<void>;
};
type CacheOptions = { maxHidden: number; idleMs: number };
export class WorkflowEditors {
  private readonly editors = new Map<string, Editor>();
  private readonly opening = new Map<string, Promise<Editor>>();
  private readonly running = new Map<string, Promise<void>>();
  private quitting = false;
  private warming = false;
  private nextWarm?: WorkflowScope;
  private lastHidden = 0;
  onPark?: () => void;
  constructor(readonly store: WorkflowStore, readonly runs: WorkflowRuns, private readonly librarySources?: (baseUrl: string) => Promise<WorkflowLibrarySource[]>,
    private readonly cache: CacheOptions = { maxHidden: 2, idleMs: 120_000 }, private readonly serviceAccess?: (scope: WorkflowScope) => WorkflowServiceAccess) {}
  isOpen(scope: WorkflowScope): boolean { return Boolean(this.editors.get(scopeKey(scope))?.visible); }
  cancelQuit(): void { this.quitting = false; for (const editor of this.editors.values()) editor.resumeSubmissions(); }
  hasEditor(scope: WorkflowScope): boolean { return this.editors.has(scopeKey(scope)) || this.opening.has(scopeKey(scope)); }
  hasWindows(): boolean { return this.editors.size > 0 || this.opening.size > 0; }
  isCachedWindow(win: BrowserWindow): boolean { return [...this.editors.values()].some(editor => editor.win === win && !editor.visible && editor.hiddenAt !== undefined); }
  async prepareQuit(): Promise<void> {
    for (const editor of this.editors.values()) clearTimeout(editor.expiry);
    await Promise.all([...this.opening.values()]);
    await Promise.allSettled([...this.running.values()]);
    await Promise.all([...this.editors.values()].map(editor => editor.parking));
    const results = await Promise.allSettled([...this.editors.values()].map(async editor => { await editor.ready; await editor.settle(); await editor.capture(true); }));
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') {
      for (const editor of this.editors.values()) editor.resumeSubmissions();
      throw failed.reason;
    }
    this.quitting = true;
  }
  async captureForServer(baseUrl: string): Promise<void> {
    await Promise.all([...this.editors.values()].filter(editor => editor.baseUrl === baseUrl && !editor.win.isDestroyed()).map(editor => editor.capture(true)));
  }
  async open(scope: WorkflowScope, visible = true): Promise<Editor> {
    const key = scopeKey(scope);
    let editor = this.editors.get(key);
    if (editor?.evicting) { await editor.evicting; editor = this.editors.get(key); }
    if (!editor || editor.win.isDestroyed()) {
      let pending = this.opening.get(key);
      if (!pending) { pending = this.create(scope).finally(() => this.opening.delete(key)); this.opening.set(key, pending); }
      editor = await pending;
    }
    if (editor.parking) await editor.parking;
    clearTimeout(editor.expiry); editor.hiddenAt = undefined;
    editor.win.webContents.setBackgroundThrottling(false);
    if (visible) { editor.visible = true; editor.win.show(); editor.win.focus(); }
    await editor.ready; editor.resumeSubmissions(); await editor.updateService?.(); return editor;
  }
  async warm(scope: WorkflowScope): Promise<void> {
    if (this.hasEditor(scope) || this.quitting) return;
    if (this.warming) { this.nextWarm = scope; return; }
    this.warming = true;
    try { const editor = await this.open(scope, false); if (!editor.visible) await this.park(scope, editor); }
    finally {
      this.warming = false;
      const next = this.nextWarm; this.nextWarm = undefined;
      if (next && !this.quitting) void this.warm(next).catch(error => console.warn('[ComfyUI prewarm]', error));
    }
  }
  async detach(scope: WorkflowScope): Promise<void> {
    if (this.nextWarm && scopeKey(this.nextWarm) === scopeKey(scope)) this.nextWarm = undefined;
    await this.opening.get(scopeKey(scope)); await this.running.get(scopeKey(scope));
    const editor = this.editors.get(scopeKey(scope)); if (!editor) return;
    await editor.ready; await this.park(scope, editor); await this.evict(scope, editor);
  }
  private async park(scope: WorkflowScope, editor: Editor): Promise<void> {
    if (editor.parking) return editor.parking;
    editor.settling = (async () => {
      await editor.settle(); await editor.capture(true);
      if (editor.win.isDestroyed()) return;
      editor.visible = false; editor.win.hide(); editor.hiddenAt = this.lastHidden = Math.max(Date.now(), this.lastHidden + 1);
      editor.win.webContents.setBackgroundThrottling(true);
      clearTimeout(editor.expiry);
      editor.expiry = setTimeout(() => { void this.evict(scope, editor).catch(error => console.warn('[ComfyUI cache]', error)); }, this.cache.idleMs);
      editor.expiry.unref();
    })();
    editor.parking = editor.settling.then(async () => {
      const hidden = [...this.editors.entries()].filter(([, value]) => value.hiddenAt !== undefined && !value.visible)
        .sort((a, b) => a[1].hiddenAt! - b[1].hiddenAt!);
      for (const [key, value] of hidden.slice(0, Math.max(0, hidden.length - this.cache.maxHidden))) await this.evictByKey(key, value);
      this.onPark?.();
    }).finally(() => { editor.parking = undefined; editor.settling = undefined; });
    await editor.parking;
  }
  private evict(scope: WorkflowScope, editor: Editor): Promise<void> { return this.evictByKey(scopeKey(scope), editor); }
  private async evictByKey(key: string, editor: Editor): Promise<void> {
    if (editor.evicting) return editor.evicting;
    if (editor.visible || editor.hiddenAt === undefined || this.running.has(key)) return;
    editor.evicting = (async () => {
      await editor.settling; await editor.capture(true);
      if (editor.visible || editor.hiddenAt === undefined || this.running.has(key)) return;
      clearTimeout(editor.expiry);
      if (!editor.win.isDestroyed()) editor.win.destroy();
    })().finally(() => { editor.evicting = undefined; });
    await editor.evicting;
  }
  async release(scope: WorkflowScope): Promise<void> {
    if (this.running.has(scopeKey(scope))) throw new Error('工作流正在提交，请稍后切换服务');
    const pending = this.opening.get(scopeKey(scope)); if (pending) await pending;
    const editor = this.editors.get(scopeKey(scope)); if (!editor) return;
    if (editor.parking) await editor.parking;
    if (editor.visible) throw new Error('请先关闭该工作流编辑器，再切换服务地址');
    if (editor.hiddenAt === undefined) await this.park(scope, editor);
    await this.evict(scope, editor);
    if (this.editors.has(scopeKey(scope))) throw new Error('编辑器已重新打开，请关闭后再切换服务');
  }
  private async create(scope: WorkflowScope): Promise<Editor> {
    const document = this.store.read(scope);
    let acceptsSubmissions = false;
    const access = this.serviceAccess?.(scope);
    const proxy = await createWorkflowProxy(scope, this.store, this.runs, this.librarySources?.(document.baseUrl), () => acceptsSubmissions, access);
    const win = new BrowserWindow({ show: false, width: 1280, height: 850, minWidth: 800, minHeight: 600,
      title: `${document.title} · Dopi`, backgroundColor: '#17191d', autoHideMenuBar: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true,
        partition: 'persist:oxlyc-comfyui-' + scopeKey(scope), backgroundThrottling: false } });
    applyToolWindowIdentity(win, 'comfyui');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== proxy.origin) event.preventDefault(); });
    const editor: Editor = { win, proxy, baseUrl: document.baseUrl, loading: true, visible: false, serialized: '', ready: Promise.resolve(), capture: async () => {}, settle: async () => {},
      resumeSubmissions: () => { acceptsSubmissions = !editor.loading; } };
    const key = scopeKey(scope); this.editors.set(key, editor);
    let checking = false, lastService = '';
    editor.updateService = async () => {
      if (!access || checking || editor.loading || win.isDestroyed()) return;
      checking = true;
      try {
        const state = await access.read(), serialized = JSON.stringify(state);
        if (serialized !== lastService && !win.isDestroyed()) {
          await win.webContents.executeJavaScript(`(${renderWorkflowServiceStatus.toString()})(${serialized})`); lastService = serialized;
        }
      } finally { checking = false; }
    };
    let capturePending: Promise<void> | null = null;
    editor.settle = async () => {
      if (win.isDestroyed()) return;
      await editor.ready;
      // Finish only an in-flight frontend submission (including seed/hooks), never wait for GPU execution.
      // Disabling auto-queue prevents completion or graph changes from creating another task during close.
      await win.webContents.executeJavaScript(`(async () => {
        const app = window.app;
        if (app.extensionManager.queueSettings) app.extensionManager.queueSettings.mode = 'disabled';
        const deadline = Date.now() + 40_000;
        while (app.processingQueue || app.queueItems?.length) {
          if (Date.now() > deadline) throw new Error('任务仍在提交，请稍后关闭页面');
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      })()`);
      acceptsSubmissions = false;
    };
    editor.capture = async (required = false) => {
      if (capturePending) await capturePending;
      if (win.isDestroyed()) return;
      if (editor.loading) { if (required) await editor.ready; else return; }
      capturePending = (async () => {
        // Workflow persistence is JSON; serialize in the renderer so reactive fields cannot leak over IPC.
        const deadline = Date.now() + (required ? 10_000 : 0);
        do {
          const serialized = await win.webContents.executeJavaScript(`(async () => JSON.stringify(await (${captureNativeWorkflowSession.toString()})(window.app)))()`) as string;
          if (serialized !== 'null') {
            const changed = serialized !== editor.serialized;
            if (changed) { this.store.saveSession(scope, JSON.parse(serialized)); editor.serialized = serialized; }
            if (changed || required) {
              // One bounded bitmap per saved view; hidden cached pages never run a screenshot timer.
              try { this.store.savePreview(scope, await win.webContents.executeJavaScript(`(${captureWorkflowPreview.toString()})(window.app)`)); }
              catch { /* Preview failure must not block the authoritative graph/session save. */ }
            }
            return;
          }
          if (!required) return;
          await new Promise(resolve => setTimeout(resolve, 100));
        } while (Date.now() < deadline);
        throw new Error('页面仍在切换或载入，请稍后关闭');
      })();
      try { await capturePending; } finally { capturePending = null; }
    };
    const initialize = async () => {
      editor.loading = true; acceptsSubmissions = false;
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline && !win.isDestroyed()) {
        // app is exposed before the frontend restores its initial workflow. Loading our draft during
        // that restore races the default graph and can silently replace the graph that Canvas Run uses.
        const ready = await win.webContents.executeJavaScript('Boolean(window.app?.graph && window.app?.loadGraphData && window.app?.graphToPrompt && window.app.extensionManager?.spinner !== true && !document.getElementById("splash-loader"))').catch(() => false);
        if (ready) {
          // The native sidebar assumes an editor graph, whereas package libraries also contain API JSON.
          // Use the frontend's own API importer (node definitions, widgets, links and missing-node UI).
          await win.webContents.executeJavaScript(`(() => {
            const app = window.app;
            if (app.__oxlycLibraryImport || typeof app.loadApiJson !== 'function') return;
            const load = app.loadGraphData.bind(app); app.__oxlycLibraryImport = true;
            app.loadGraphData = async (graph, clean, restore, workflow, options) => {
              if (workflow?.path?.startsWith('workflows/环境工作流/') && graph && !Array.isArray(graph.nodes)
                && Object.keys(graph).length && Object.values(graph).every(node => node && typeof node.class_type === 'string')) {
                await app.loadApiJson(graph, workflow.filename || '工作流.json', options); return;
              }
              return load(graph, clean, restore, workflow, options);
            };
          })()`);
          const saved = this.store.read(scope), graph = saved.graph || EMPTY_GRAPH;
          const session = validateWorkflowSession(saved.editorSession || { version: 1, activePath: 'workflows/未命名工作流.json',
            tabs: [{ path: 'workflows/未命名工作流.json', title: uiText('untitledWorkflow'), graph, initialGraph: graph, temporary: true, modified: false }] });
          await win.webContents.executeJavaScript(`(async () => { await (${restoreNativeWorkflowSession.toString()})(window.app, ${JSON.stringify(session)}); })()`);
          if (saved.editorMode !== 'tabs' && session.tabs.length === 1)
            await win.webContents.executeJavaScript(`(${installSingleWorkflow.toString()})(window.app, ${captureNativeWorkflowSession.toString()})`);
          editor.loading = false;
          await editor.capture(); acceptsSubmissions = true; return;
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error('ComfyUI 编辑器未就绪，请确认所连接的服务已启动，并能正常打开 ComfyUI 页面');
    };
    editor.ready = (async () => { await win.loadURL(proxy.origin + '/'); await initialize(); })();
    let initialLoad = true;
    win.webContents.on('did-finish-load', () => {
      if (initialLoad) { initialLoad = false; return; }
      editor.ready = initialize();
      editor.ready.catch(error => { if (!win.isDestroyed()) win.setTitle(error.message); });
    });
    win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) { editor.loading = true; acceptsSubmissions = false; } });
    // The interval only serializes in this separate editor renderer, never on the canvas animation path.
    const timer = setInterval(() => { if (editor.visible) {
      void editor.capture().catch(error => { if (!win.isDestroyed()) win.setTitle('工作流保存失败：' + error.message); });
      void editor.updateService?.().catch(() => {});
    } }, 1500);
    timer.unref();
    win.on('close', event => {
      if (this.quitting) { event.preventDefault(); win.destroy(); return; }
      event.preventDefault();
      if (editor.parking) return;
      void this.park(scope, editor).catch(error => {
        acceptsSubmissions = !editor.loading;
        void dialog.showMessageBox(win, { type: 'error', message: uiText('workflowHasUnsavedChangesTheWindowRemainsOpen'), detail: error.message });
      });
    });
    win.on('closed', () => { clearTimeout(editor.expiry); clearInterval(timer); proxy.close(); if (this.editors.get(key) === editor) this.editors.delete(key); });
    editor.ready.catch(() => { editor.loading = true; if (!win.isDestroyed()) win.destroy(); });
    return editor;
  }
  async replace(scope: WorkflowScope, graph: WorkflowGraph): Promise<void> {
    const editor = this.editors.get(scopeKey(scope));
    if (editor) {
      await editor.ready; await editor.capture(); editor.loading = true;
      try {
        await loadEditorGraph(editor.win, graph);
        editor.serialized = '';
      } finally { editor.loading = false; }
      await editor.capture(true);
    } else this.store.saveGraph(scope, graph);
  }
  async useTemplate(scope: WorkflowScope, graph: WorkflowGraph, filename: string): Promise<void> {
    await this.capture(scope);
    const previous = this.store.read(scope);
    if (previous.editorSession) this.store.archiveSession(scope, previous.editorSession);
    else if (previous.graph) this.store.archiveSession(scope, { version: 1, activePath: 'workflows/原工作流.json', tabs: [
      { path: 'workflows/原工作流.json', title: uiText('originalWorkflow'), graph: previous.graph, initialGraph: previous.graph, temporary: true, modified: true },
    ] });
    const editor = this.editors.get(scopeKey(scope));
    if (editor) {
      await editor.ready;
      await editor.win.webContents.executeJavaScript(`(async () => {
        const app = window.app, graph = ${JSON.stringify(graph)};
        const workflow = app.extensionManager.workflow.createTemporary(${JSON.stringify(filename)}, graph);
        await app.loadGraphData(graph, true, false, workflow);
      })()`);
      await editor.capture(true);
    } else {
      const name = 'workflows/' + filename;
      this.store.saveSession(scope, { version: 1, activePath: name, tabs: [{ path: name, title: filename.replace(/\.json$/i, ''), graph, initialGraph: graph, temporary: true, modified: false }] });
    }
  }
  async refreshLibraries(): Promise<void> {
    await Promise.allSettled([...this.editors.values()].map(async editor => {
      if (editor.loading || editor.win.isDestroyed()) return;
      if (!editor.win.isDestroyed()) await editor.win.webContents.executeJavaScript(`(async () => {
        const store = window.app.extensionManager.workflow;
        await (store.syncWorkflows ? store.syncWorkflows() : store.loadWorkflows());
      })()`);
    }));
  }
  async capture(scope: WorkflowScope): Promise<void> { const editor = this.editors.get(scopeKey(scope)); if (editor) { await editor.ready; await editor.capture(true); } }
  run(scope: WorkflowScope): Promise<void> {
    const key = scopeKey(scope), previous = this.running.get(key);
    if (previous) return previous;
    const pending = this.runInner(scope).finally(() => this.running.delete(key));
    this.running.set(key, pending); return pending;
  }
  private async runInner(scope: WorkflowScope): Promise<void> {
    // A stale canvas button is a request to reconcile its existing job, not to enqueue another one.
    if (!await this.canStartRun(scope)) return;
    const editor = await this.open(scope, false);
    try {
      await editor.capture(true);
      if (!await this.canStartRun(scope)) return;
      const previousRuns = new Set(this.store.read(scope).runs.map(run => run.id));
      // Let the real frontend expand subgraphs and custom widgets; it owns UI->API semantics.
      // app.queuePrompt also preserves extension hooks, seed updates, auth and frontend node validation.
      const queued = await editor.win.webContents.executeJavaScript(`(async () => {
        if (window.app.processingQueue || window.app.queueItems?.length) return false;
        const compiled = await window.app.graphToPrompt();
        if (!compiled?.output || !Object.keys(compiled.output).length) throw new Error('工作流没有可执行节点，请先添加节点并连接输出');
        await window.app.queuePrompt(0, 1);
        return true;
      })()`);
      if (!queued) return;
      const submitted = this.store.read(scope).runs.find(run => !previousRuns.has(run.id));
      if (!submitted) throw new Error('ComfyUI 尚未接受任务，请打开编辑器检查缺失的节点、模型或输入');
      if (submitted.state === 'failed' || submitted.state === 'recoverable') throw new Error(submitted.error || '工作流提交未完成');
      await editor.capture();
    } finally {
      if (!editor.visible && !editor.win.isDestroyed()) await this.park(scope, editor);
    }
  }
  private async canStartRun(scope: WorkflowScope): Promise<boolean> {
    const unresolved = this.store.read(scope).runs.filter(run => ['submitting', 'queued', 'running', 'recoverable', 'not_found'].includes(run.state));
    if (!unresolved.length) return true;
    await this.runs.refresh(scope);
    const latest = this.store.read(scope).runs;
    if (latest.some(run => ['submitting', 'queued', 'running', 'recoverable'].includes(run.state))) return false;
    // Missing historical receipts are not current jobs. Recheck them on every explicit Run,
    // then permit a new submission only when none has reappeared in the backend queue/history.
    return unresolved.every(run => latest.find(item => item.id === run.id)?.state === 'not_found');
  }
}

export function registerWorkflowEditorQuit(editors: WorkflowEditors, canQuit: () => boolean = () => true, stopOwnedServices?: () => Promise<void>): void {
  let ready = false, saving = false;
  app.on('before-quit', event => {
    if (ready || (!editors.hasWindows() && !stopOwnedServices)) return;
    event.preventDefault();
    if (saving) return;
    saving = true;
    void editors.prepareQuit().then(() => stopOwnedServices?.()).then(() => { ready = true; app.quit(); }).catch(error => {
      saving = false;
      editors.cancelQuit();
      void dialog.showMessageBox({ type: 'error', message: uiText('comfyuiSaveOrStopIsIncompleteExitPaused'), detail: String(error.message || error) });
    });
  });
  // Hidden cached pages must not keep a Windows/Linux app alive after its last visible window closes.
  const checkCachedWindows = () => {
    setImmediate(() => {
      if (process.platform === 'darwin' || !editors.hasWindows() || !canQuit()) return;
      const remaining = BrowserWindow.getAllWindows();
      if (remaining.length && remaining.every(win => editors.isCachedWindow(win))) app.quit();
    });
  };
  editors.onPark = checkCachedWindows;
  app.on('browser-window-created', (_event, window) => window.on('closed', checkCachedWindows));
}
