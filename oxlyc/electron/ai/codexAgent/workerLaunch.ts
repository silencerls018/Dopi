import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertCodexThreadSelection, CodexRpc, safeCodexError, type RpcLaunch } from './rpcClient';
import type { ChatToolCall, ToolSelection } from '../qoderAgent/toolBridge';
import { inactivityTimer } from '../inactivityTimer';

export type CodexModelOption = { id: string; name: string; description?: string; isDefault?: boolean;
  defaultReasoningEffort?: string; supportedReasoningEfforts?: Array<{ reasoningEffort: string; description?: string }> };
export function codexImageInputs(messages: Array<{ role: string; content: unknown }> = []): Array<{ type: 'image'; url: string }> {
  return messages.flatMap(message => Array.isArray(message.content) ? message.content.flatMap(part => {
    if (!part || part.type !== 'image_url') return [];
    const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
    if (typeof url !== 'string' || !/^(https?:\/\/|data:image\/)/i.test(url)) throw new Error('Codex 图片输入需要 HTTP 地址或图片 data URL。');
    return [{ type: 'image' as const, url }];
  }) : []);
}
export async function listCodexModels(bin: string, timeoutMs = 30_000, launch?: RpcLaunch): Promise<CodexModelOption[]> {
  return (await readCodexModelCatalog(bin, timeoutMs, launch)).models;
}

export async function readCodexModelCatalog(bin: string, timeoutMs = 30_000, launch?: RpcLaunch) {
  const rpc = new CodexRpc(bin, undefined, launch);
  // The CLI can answer model/list successfully from a bundled catalog after a
  // failed refresh. Keep only a boolean, never relay raw account diagnostics.
  const marker = 'failed to refresh available models';
  let degraded = false, prefix = 0;
  rpc.child.stderr.on('data', (chunk: Buffer) => {
    if (degraded) return;
    const text = marker.slice(0, prefix) + chunk.toString('utf8').toLowerCase();
    degraded = text.includes(marker);
    prefix = Math.min(marker.length - 1, text.length);
    while (prefix && !text.endsWith(marker.slice(0, prefix))) prefix--;
  });
  const timer = setTimeout(() => rpc.close(), timeoutMs);
  try {
    await rpc.initialize();
    const models: CodexModelOption[] = [];
    let cursor: unknown = null;
    const seen = new Set<string>();
    do {
      const result = await rpc.request('model/list', { limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}) });
      for (const entry of Array.isArray(result.data) ? result.data : []) {
        const item = entry as Record<string, unknown>;
        if (typeof item.model !== 'string' || seen.has(item.model)) continue;
        seen.add(item.model);
        const efforts = Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts.flatMap(option =>
          option && typeof option.reasoningEffort === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(option.reasoningEffort)
            ? [{ reasoningEffort: option.reasoningEffort, description: typeof option.description === 'string' ? option.description : undefined }] : []) : [];
        models.push({ id: item.model, name: String(item.displayName || item.model),
          description: typeof item.description === 'string' ? item.description : undefined, isDefault: item.isDefault === true,
          defaultReasoningEffort: efforts.find(option => option.reasoningEffort === item.defaultReasoningEffort)?.reasoningEffort,
          supportedReasoningEfforts: efforts });
      }
      if (result.nextCursor === cursor && cursor) throw new Error('模型列表分页没有推进。');
      cursor = result.nextCursor;
    } while (cursor);
    if (!models.length) throw new Error('未获取到模型列表，请更新 Codex 后重试。');
    return { models, warning: degraded ? 'Codex 在线刷新模型失败，当前显示客户端返回的备用列表，可能不完整。请检查网络后重新读取。' : '' };
  } finally { clearTimeout(timer); rpc.close(); }
}

/** One ephemeral text completion. Tool proposals are returned to the HTTP caller,
 * never executed here, and the native turn stops before receiving a tool result. */
export async function runCodexText(bin: string, prompt: string, system: string, onText: (text: string) => void,
  signal: AbortSignal, timeoutMs: number, selection: ToolSelection, model?: string, launch?: RpcLaunch,
  images: Array<{ type: 'image'; url: string }> = [], reasoningEffort?: string): Promise<ChatToolCall | void> {
  if (signal.aborted) throw new Error('已取消');
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-codex-text-'));
  const rpc = new CodexRpc(bin, cwd, launch);
  try {
    return await new Promise<ChatToolCall | void>((resolve, reject) => {
      let settled = false;
      const streamed = new Set<string>();
      const finish = (error?: Error, call?: ChatToolCall) => {
        if (settled) return;
        settled = true; timer.clear(); signal.removeEventListener('abort', abort); rpc.close();
        if (error) reject(error); else resolve(call);
      };
      const abort = () => finish(new Error('已取消'));
      const timer = inactivityTimer(timeoutMs, () => finish(new Error('Codex 文本调用超时：连续没有有效进展，请检查网络或额度。')));
      signal.addEventListener('abort', abort, { once: true });
      rpc.onError = error => finish(error);
      rpc.onFrame = frame => {
        const params = frame.params || {};
        if (typeof params.delta === 'string' && params.delta.length
          && /^item\/(?:agentMessage|reasoning)\/(?:delta|textDelta|summaryTextDelta)$/.test(frame.method || '')) timer.progress();
        if (frame.method === 'item/tool/call' && frame.id !== undefined) {
          const name = String(params.tool || '');
          if (params.namespace || !selection.tools.some(tool => tool.function.name === name)) {
            finish(new Error('Codex 请求了本次未授权的工具。')); return;
          }
          finish(undefined, { id: String(params.callId || `call_${randomUUID()}`), type: 'function',
            function: { name, arguments: JSON.stringify(params.arguments ?? {}) } });
        } else if (frame.method && frame.id !== undefined) {
          finish(new Error('Codex 请求了本次不支持的本机操作。'));
        } else if (frame.method === 'item/agentMessage/delta') {
          streamed.add(String(params.itemId)); onText(String(params.delta || ''));
        } else if (frame.method === 'item/completed') {
          const item = params.item as Record<string, unknown> | undefined;
          if (item?.type === 'agentMessage' && !streamed.has(String(item.id)) && typeof item.text === 'string') {
            if (item.text.length) timer.progress();
            onText(item.text);
          }
        } else if (frame.method === 'turn/completed') {
          const turn = params.turn as { status?: string; error?: { message?: string } } | undefined;
          if (turn?.status !== 'completed') finish(safeCodexError(turn?.error?.message || '原生调用未完成。'));
          else finish(selection.required ? new Error('Codex 没有返回要求的工具调用。') : undefined);
        }
      };
      void (async () => {
        await rpc.initialize();
        const started = await rpc.request('thread/start', {
          ...(model ? { model } : {}), modelProvider: 'openai', allowProviderModelFallback: false,
          ...(reasoningEffort && { config: { model_reasoning_effort: reasoningEffort } }),
          cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, environments: [], selectedCapabilityRoots: [],
          baseInstructions: 'You are a text completion provider. Answer only from the supplied conversation. Do not access local files, run commands, browse, or use built-in tools. Only propose the supplied dynamic tools when needed; the host executes them.',
          developerInstructions: system + (selection.required ? '\nYou must call one of the supplied dynamic tools.' : ''),
          dynamicTools: selection.tools.map(tool => ({ type: 'function', name: tool.function.name,
            description: tool.function.description || tool.function.name,
            inputSchema: tool.function.parameters || { type: 'object', properties: {} } })),
        });
        if (settled) return;
        const thread = started.thread as { id?: string } | undefined;
        if (!thread?.id) throw new Error('Codex 未创建文本会话，请更新客户端。');
        assertCodexThreadSelection(started, model, reasoningEffort);
        await rpc.request('turn/start', { threadId: thread.id, input: [{ type: 'text', text: prompt }, ...images],
          ...(reasoningEffort ? { effort: reasoningEffort } : {}) });
      })().catch(error => { if (!settled) finish(safeCodexError(error)); });
    });
  } finally {
    rpc.close();
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 1000);
      void rpc.exited.then(() => { clearTimeout(timer); resolve(); });
    });
    // Only this freshly created request directory is removed; never Codex auth or project data.
    if (path.dirname(path.resolve(cwd)) === path.resolve(os.tmpdir()) && path.basename(cwd).startsWith('oxlyc-codex-text-')) {
      try { rmSync(cwd, { recursive: true, force: true }); } catch { /* Native process may still be releasing its cwd. */ }
    }
  }
}
