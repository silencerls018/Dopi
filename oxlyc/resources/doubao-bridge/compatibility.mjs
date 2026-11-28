import { evaluateWithWatchdog, runtimeParameters } from './upstream/protocol.mjs';

// Desktop releases do not define a public protocol version. Gate the contracts
// we actually use, not the marketing version (including unknown future builds).
export async function inspectCompatibility(client) {
  let runtime;
  try { runtime = await runtimeParameters(client); }
  catch (error) { throw new Error(`豆包兼容检测失败（运行参数）：${error.message}`); }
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
