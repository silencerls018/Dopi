import { readProxyPrefs } from '../../proxySettings';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { buildWorkBuddyEnv } from '../workbuddyAgent/workerLaunch';
import type { WorkBuddyEntry } from '../workbuddyAgent/installationDiscovery';
import type { RawLanguageModel } from '@tencent-ai/agent-sdk';

export type WorkBuddyNativeModelMetadata = { defaultModelId: string; models: RawLanguageModel[] };

/** Read the CLI account default through the public SDK, without inference or a persistent session. */
export async function resolveWorkBuddyDefaultModel(entry: WorkBuddyEntry, signal: AbortSignal, timeoutMs = 30_000): Promise<string> {
  return (await readWorkBuddyNativeModelMetadata(entry, signal, timeoutMs)).defaultModelId;
}

/** Public metadata only, sharing the existing native account environment and default-model initialization. */
export async function readWorkBuddyNativeModelMetadata(entry: WorkBuddyEntry, signal: AbortSignal, timeoutMs = 30_000): Promise<WorkBuddyNativeModelMetadata> {
  signal.throwIfAborted();
  const { unstable_v2_createSession } = await import('@tencent-ai/agent-sdk');
  signal.throwIfAborted();
  let proxy;
  try { proxy = readProxyPrefs(); } catch { /* Standalone probes do not have an Electron settings root. */ }
  const clean = buildNativeAccountEnv('workbuddy', buildWorkBuddyEnv('', process.env, proxy));
  // SDK merges process.env; explicitly clear values removed by the native account adapter.
  const env = Object.fromEntries([...new Set([...Object.keys(process.env), ...Object.keys(clean)])].map(key => [key, clean[key] || '']));
  const session = unstable_v2_createSession({ environment: 'internal', pathToCodebuddyCode: entry.runtimeScript || entry.hostExe,
    ...(entry.runtimeScript ? { executable: entry.hostExe } : {}), env,
    tools: [], permissionMode: 'dontAsk', settingSources: [], strictMcpConfig: true, persistSession: false });
  let timer: NodeJS.Timeout | undefined;
  let abort: () => void = () => undefined;
  try {
    // connect() alone only prewarms this SDK version. A public catalog request
    // completes CLI initialization and populates getModel(), without submitting a prompt.
    const models = await Promise.race([session.getAvailableModelsRaw(), new Promise<never>((_resolve, reject) => {
      abort = () => reject(new Error('已停止'));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      timer = setTimeout(() => reject(new Error('读取 WorkBuddy 默认模型超时，请明确选择模型或稍后重试')), timeoutMs);
    })]);
    signal.throwIfAborted();
    // RawLanguageModel.isDefault is absent from the actual 2.182 catalog. getModel
    // reads the initialized CLI's currentModelId instead of guessing the first model.
    const model = session.getModel();
    if (!model || model === 'auto') throw new Error('WorkBuddy 未返回账号默认模型，请明确选择一个模型后重试');
    return { defaultModelId: model, models };
  } finally {
    clearTimeout(timer); signal.removeEventListener('abort', abort); session.close();
  }
}
