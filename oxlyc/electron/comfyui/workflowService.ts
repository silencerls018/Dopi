import { probeRuntime } from './runtimeProcess';

export type WorkflowServiceState = { baseUrl: string; online: boolean; canStart: boolean; message: string };
export type WorkflowServiceAccess = { read: (force?: boolean) => Promise<WorkflowServiceState>; start: () => Promise<WorkflowServiceState> };

/** Shared, bounded health checks only. This class never starts or discovers an environment. */
export class WorkflowServiceHealth {
  private cache = new Map<string, { time: number; value: Awaited<ReturnType<typeof probeRuntime>> }>();
  private pending = new Map<string, ReturnType<typeof probeRuntime>>();
  invalidate(baseUrl: string) { this.cache.delete(baseUrl); this.pending.delete(baseUrl); }
  async read(baseUrl: string, force = false) {
    const cached = this.cache.get(baseUrl);
    if (!force && cached && Date.now() - cached.time < 3000) return cached.value;
    let operation = this.pending.get(baseUrl);
    if (!operation) {
      operation = probeRuntime(baseUrl).then(value => {
        // A stop/start invalidates any probe that was already in flight.
        if (this.pending.get(baseUrl) === operation) {
          this.cache.delete(baseUrl); this.cache.set(baseUrl, { value, time: Date.now() });
          while (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value!);
        }
        return value;
      }).finally(() => { if (this.pending.get(baseUrl) === operation) this.pending.delete(baseUrl); });
      this.pending.set(baseUrl, operation);
    }
    return operation;
  }
}

/** Runs inside the cached native frontend; never changes its graph or queues a task. */
export function renderWorkflowServiceStatus(state: WorkflowServiceState): void {
  const id = 'oxlyc-service-status';
  let host = document.getElementById(id);
  if (state.online) { host?.remove(); return; }
  const disableAutoQueue = () => {
    const queue = (window as unknown as { app?: { extensionManager?: { queueSettings?: { mode: string } } } }).app?.extensionManager?.queueSettings;
    if (queue) queue.mode = 'disabled';
  };
  disableAutoQueue();
  if (!host) {
    host = document.createElement('div'); host.id = id; host.setAttribute('role', 'status');
    host.style.cssText = 'position:fixed;z-index:2147483000;top:60px;left:50%;transform:translateX(-50%);max-width:calc(100% - 32px);padding:10px 14px;display:flex;align-items:center;gap:12px;background:#352d22;color:#ffe0aa;border:1px solid #a9854c;border-radius:8px;font:13px sans-serif;box-shadow:0 4px 18px #0006';
    document.body.append(host);
  }
  host.replaceChildren();
  const text = document.createElement('span'); text.textContent = state.message + ' · ' + state.baseUrl; host.append(text);
  if (state.canStart) {
    const button = document.createElement('button'); button.textContent = '启动服务';
    button.style.cssText = 'flex-shrink:0;padding:6px 10px;border-radius:5px;border:1px solid #b7aa87;background:#e4d5ab;color:#24211c;cursor:pointer';
    button.onclick = async () => {
      disableAutoQueue();
      button.disabled = true; button.textContent = '正在启动…';
      try {
        const response = await fetch('/oxlyc/start-service', { method: 'POST' });
        const result = await response.json();
        if (!response.ok || !result.online) throw new Error(result.error || result.message || '服务尚未就绪');
        host?.remove();
      } catch (error) { text.textContent = (error as Error).message; button.disabled = false; button.textContent = '启动服务'; }
    };
    host.append(button);
  }
}
