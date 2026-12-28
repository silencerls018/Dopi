import crypto from 'node:crypto';
import type { WorkflowRun, WorkflowScope } from './workflowContract';
import { scopeKey, WorkflowStore } from './workflowStore';
import { collectWorkflowOutputs, downloadWorkflowOutput, workflowOutputPlacement } from './workflowOutputs';
import { comfyError, objectValue, type ComfyQueue, type ComfyHistory } from './workflowProtocol';

type Json = Record<string, unknown>;
// A timed-out POST may still be validating upstream. Do not release that submission immediately.
const SUBMISSION_SETTLE_MS = 120_000;
async function readQueue(baseUrl: string): Promise<ComfyQueue> {
  const queue = await comfyJson<ComfyQueue>(baseUrl, '/queue');
  if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending)) throw new Error('ComfyUI 队列响应不完整，暂时无法确认任务状态');
  return queue;
}
async function readHistory(baseUrl: string, route: string): Promise<ComfyHistory> {
  const history = await comfyJson<ComfyHistory>(baseUrl, route);
  if (!history || typeof history !== 'object' || Array.isArray(history) || Object.values(history).some(entry =>
    !entry || typeof entry !== 'object' || !('prompt' in entry || 'outputs' in entry || 'status' in entry)))
    throw new Error('ComfyUI 历史响应不完整，暂时无法确认任务状态');
  return history;
}
export async function comfyJson<T = Json>(base: string, route: string, body?: unknown): Promise<T> {
  const response = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000), redirect: 'error' });
  const text = await response.text();
  const value = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(value.error ? comfyError(value.error) : `ComfyUI HTTP ${response.status}`);
  return value;
}
export class WorkflowRuns {
  private readonly refreshing = new Map<string, Promise<void>>();
  private readonly submitting = new Set<string>();
  constructor(readonly store: WorkflowStore, private readonly resolveRoot: (id: string) => string | null) {}
  patch(scope: WorkflowScope, id: string, patch: Partial<WorkflowRun>): void {
    this.store.update(scope, doc => ({ ...doc, runs: doc.runs.map(run => run.id === id ? { ...run, ...patch, updatedAt: Date.now() } : run) }));
  }
  async submit(scope: WorkflowScope, body: Json): Promise<Json> {
    const document = this.store.read(scope);
    if (!body.prompt || typeof body.prompt !== 'object') throw new Error('工作流没有可执行节点');
    const id = crypto.randomUUID();
    const run: WorkflowRun = { id, baseUrl: document.baseUrl, state: 'submitting', createdAt: Date.now(), updatedAt: Date.now(), outputs: [] };
    // Persist the request identity before submission. Never retry POST /prompt automatically after a timeout.
    this.store.update(scope, doc => ({ ...doc, runs: [run, ...doc.runs] }));
    this.submitting.add(id);
    const payload = { ...body, client_id: scopeKey(scope), extra_data: { ...objectValue(body.extra_data), oxlyc_run_id: id, oxlyc_scope: scopeKey(scope) } };
    try {
      const response = await fetch(document.baseUrl + '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(30_000), redirect: 'error' });
      const result = await response.json() as Json;
      if (!response.ok || !result.prompt_id) {
        const reason = result.error ? comfyError(result.error) : JSON.stringify(result.node_errors || result);
        this.patch(scope, id, { state: 'failed', error: String(reason).slice(0, 2000) });
        return { ...result, oxlyc_http_status: response.status >= 400 ? response.status : 400 };
      }
      this.patch(scope, id, { state: 'queued', promptId: String(result.prompt_id) });
      return result;
    } catch (error) {
      this.patch(scope, id, { state: 'recoverable', error: '提交结果待确认，请刷新运行记录；不会自动重复提交。' });
      throw error;
    } finally { this.submitting.delete(id); }
  }
  refresh(scope: WorkflowScope): Promise<void> {
    const key = scopeKey(scope), existing = this.refreshing.get(key);
    if (existing) return existing;
    const pending = this.refreshInner(scope).finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, pending); return pending;
  }
  private async refreshInner(scope: WorkflowScope): Promise<void> {
    const document = this.store.read(scope);
    const pending = document.runs.filter(run => ['submitting', 'queued', 'running', 'recoverable', 'not_found'].includes(run.state) || run.outputs.some(out => out.error));
    for (const run of pending) {
      try {
        let promptId = run.promptId;
        if (!promptId) {
          const [queue, history] = await Promise.all([readQueue(run.baseUrl), readHistory(run.baseUrl, '/history?max_items=200')]);
          const items = [...queue.queue_running || [], ...queue.queue_pending || [], ...Object.values(history).map(entry => entry.prompt)];
          const match = items.find(item => item?.[3]?.oxlyc_run_id === run.id && item?.[3]?.oxlyc_scope === scopeKey(scope));
          if (!match) { this.markMissing(scope, run); continue; }
          promptId = String(match[1]); this.patch(scope, run.id, { promptId });
        }
        const history = await readHistory(run.baseUrl, '/history/' + encodeURIComponent(promptId));
        const result = history[promptId];
        if (result) {
          const failure = result.status?.messages?.find(item => ['execution_error', 'execution_interrupted'].includes(item[0]));
          if (result.status?.status_str === 'error' || failure) {
            this.patch(scope, run.id, { state: failure?.[0] === 'execution_interrupted' ? 'cancelled' : 'failed',
              error: String(failure?.[1]?.exception_message || '工作流执行未完成').slice(0, 2000) }); continue;
          }
          const outputs = collectWorkflowOutputs(result.outputs || {});
          // A retry of an older run must retain its archived file descriptors.
          outputs.push(...run.outputs.filter(output => output.kind === 'model3d'));
          const root = this.resolveRoot(scope.projectId);
          if (!root) throw new Error('项目已移除，停止写入结果');
          const placement = outputs.some(output => output.filename) ? workflowOutputPlacement(root, scope, document.title) : undefined;
          const imported = [];
          for (const output of outputs) {
            const previous = run.outputs.find(item => item.id === output.id && item.url);
            try { imported.push(previous || await downloadWorkflowOutput(scope.projectId, root, run.baseUrl, run.id, output, placement)); }
            catch (error) { imported.push({ ...output, error: String((error as Error).message) }); }
          }
          this.patch(scope, run.id, { state: 'completed', outputs: imported, error: imported.some(item => item.error) ? '部分结果未下载，可重新拉取' : undefined });
        } else {
          const queue = await readQueue(run.baseUrl);
          const running = (queue.queue_running || []).some(item => item[1] === promptId);
          const queued = (queue.queue_pending || []).some(item => item[1] === promptId);
          if (!running && !queued) { this.markMissing(scope, run); continue; }
          const state = running ? 'running' : 'queued';
          if (run.state !== state || run.error) this.patch(scope, run.id, { state, error: undefined });
        }
      } catch (error) {
        const message = `连接暂时中断，保留任务记录：${(error as Error).message}`;
        if (run.state !== 'recoverable' || run.error !== message) this.patch(scope, run.id, { state: 'recoverable', error: message });
      }
    }
  }
  private markMissing(scope: WorkflowScope, run: WorkflowRun): void {
    const settling = this.submitting.has(run.id) || Date.now() - run.createdAt < SUBMISSION_SETTLE_MS;
    const state = settling ? 'recoverable' : 'not_found';
    const error = settling ? '提交回执尚未确认，正在核对；暂不重复提交，请稍后刷新。'
      : '服务队列和可查询历史中未找到这条旧任务，无法确认原结果；记录已保留，不会自动重跑。';
    if (run.state !== state || run.error !== error) this.patch(scope, run.id, { state, error });
  }
  async cancel(scope: WorkflowScope, runId: string): Promise<void> {
    const run = this.store.read(scope).runs.find(item => item.id === runId);
    if (!run?.promptId) throw new Error('尚未取得任务编号，不能安全取消');
    // MiniMax 0.34.1's jobs API uses interrupt_if_running under the queue lock. Never call global /interrupt.
    const result = await comfyJson<{ cancelled: boolean }>(run.baseUrl, '/api/jobs/' + encodeURIComponent(run.promptId) + '/cancel', {});
    await this.refresh(scope);
    const latest = this.store.read(scope).runs.find(item => item.id === runId);
    if (result.cancelled && latest && ['recoverable', 'not_found'].includes(latest.state)) this.patch(scope, runId, { state: 'cancelled', error: undefined });
  }
}
