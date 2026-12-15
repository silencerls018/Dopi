import { setTimeout as delay } from 'node:timers/promises';
import { evaluateWithWatchdog, runtimeParameters } from './upstream/protocol.mjs';

// On cold start the desktop exposes its chat target before the first /im/
// resource is visible. Wait on this renderer only. Never open a conversation,
// retry a send, or substitute a previous account's runtime parameters.
async function readyRuntime(client, signal) {
  const deadline = Date.now() + 8000;
  let interval = 250;
  for (;;) {
    signal?.throwIfAborted();
    try { return await runtimeParameters(client); }
    catch (error) {
      if (!/Doubao runtime parameters are not ready\b/i.test(error.message))
        throw new Error(`豆包兼容检测失败（运行参数）：${error.message}`, { cause: error });
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        throw new Error('豆包聊天页尚未就绪。请在豆包打开聊天页后再验证，无需发送消息。', { cause: error });
      await delay(Math.min(interval, remaining), undefined, { signal });
      interval = Math.min(interval * 2, 1000);
    }
  }
}

// Desktop releases do not define a public protocol version. Gate the contracts
// we actually use, not the marketing version (including unknown future builds).
export async function inspectCompatibility(client, signal) {
  const runtime = await readyRuntime(client, signal);
  const version = runtime.params.doubao_pc_version || runtime.params.pc_version || '未知版本';
  const missing = await evaluateWithWatchdog(client, `(() => {
    const capabilities = {
      fetch: typeof fetch === 'function',
      AbortController: typeof AbortController === 'function',
      'AbortSignal.timeout': typeof globalThis.AbortSignal?.timeout === 'function',
      TextDecoder: typeof TextDecoder === 'function',
      'crypto.randomUUID': typeof globalThis.crypto?.randomUUID === 'function',
      'ReadableStream.getReader': typeof globalThis.ReadableStream?.prototype?.getReader === 'function',
    };
    return Object.keys(capabilities).filter(key => !capabilities[key]);
  })()`, 4000);
  if (!Array.isArray(missing) || missing.length) {
    throw new Error(`豆包兼容检测失败（${version}）：缺少消息传输能力 ${Array.isArray(missing) ? missing.join('、') : '检测结果无效'}。请更新接入组件。`);
  }
  return { version };
}
