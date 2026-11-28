import { isNativeTextBridgeEnabled } from '../../settings/nativeTextCompatibility';
import { nativeTextCompatibilityMessage } from '../../shared/legacyNativeTextBridge';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { resolveCodexBin } from '../../catalog/codexCli';
import { mutateCatalog } from '../../catalog/catalogStore';
import { CODEX_AGENT_FIXED_PORT, CODEX_AGENT_VENDOR_KEY, CODEX_AGENT_VENDOR_SEED } from '../../catalog/codexAgentVendor';
import { checkCodexLogin } from '../../roles/codexLogin';
import { syncGeneralApiRuntimeToMainProfile } from '../hermes/roleProfileSync';
import { startQoderAgentServer, newQoderAgentToken, isQoderAgentToken, type QoderAgentServerHandle, type QoderAgentServerOptions } from '../qoderAgent/chatServer';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import { codexImageInputs, listCodexModels, runCodexText, type CodexModelOption } from './workerLaunch';
import { NativeAccountProbe } from '../nativeAccountProbe';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { ensureNativeCli } from '../nativeCliInstall';
export type CodexAgentStatus = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error'; message: string;
  enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string;
  models?: string[]; modelOptions?: CodexModelOption[]; reasoningEffort: string;
};

type Settings = { enabled: boolean; token: string; model: string; reasoningEffort: string };
type Options = QoderAgentServerOptions & { checkLogin?: typeof checkCodexLogin; listModels?: typeof listCodexModels; resyncProfiles?: () => void };
let handle: QoderAgentServerHandle | undefined;
let mutation: Promise<unknown> = Promise.resolve();
let cache: { bin: string; at: number; models: CodexModelOption[] } | undefined;
let pending: { bin: string; promise: Promise<CodexModelOption[]> } | undefined;
const loginProbe = new NativeAccountProbe<Awaited<ReturnType<typeof checkCodexLogin>>>(value => value.ok);
const settingsPath = () => path.join(getSettingsRoot(), 'codex-agent.json');

export function normalizeCodexSettings(value: unknown): Settings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return { enabled: input.enabled === true, token: isQoderAgentToken(input.token) ? input.token : '',
    model: typeof input.model === 'string' ? input.model.trim() : '',
    reasoningEffort: typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : '' };
}
export function readCodexAgentSettings(): Settings {
  try { return normalizeCodexSettings(readJsonFile(settingsPath())); } catch { return normalizeCodexSettings(null); }
}
function writeSettings(settings: Settings) { writeJsonFileAtomic(settingsPath(), settings); }
export function resolveCodexAgentEntry(): QoderAgentEntry | null {
  let bin = resolveCodexBin();
  if (!path.isAbsolute(bin)) {
    const found = (process.env.PATH || '').split(path.delimiter).map(dir => path.join(dir, bin)).find(file => existsSync(file));
    if (!found) return null;
    bin = found;
  }
  return existsSync(bin) ? { hostExe: bin, installDir: path.dirname(bin) } : null;
}
function serialize<T>(action: () => Promise<T>): Promise<T> {
  const result = mutation.then(action, action); mutation = result.catch(() => undefined); return result;
}
export const prepareCodexCli = () => ensureNativeCli('codex', resolveCodexAgentEntry, process.env.CODEX_BIN || '');
const modelCacheKey = (bin: string | undefined) => JSON.stringify([bin, nativeAccountNetworkKey('codex')]);
async function models(entry: QoderAgentEntry, force: boolean, list = listCodexModels) {
  if (pending?.bin === modelCacheKey(entry.hostExe)) return pending.promise;
  if (!force && cache?.bin === modelCacheKey(entry.hostExe) && Date.now() - cache.at < 60_000) return cache.models;
  const key = modelCacheKey(entry.hostExe);
  const promise = list(entry.hostExe).then(value => { cache = { bin: key, at: Date.now(), models: value }; return value; });
  pending = { bin: key, promise };
  try { return await promise; } finally { if (pending?.promise === promise) pending = undefined; }
}
/** Fast login state is independent from the model-list request. */
export async function getCodexAgentStatus(options: Options = {}, force = false, snapshot = false): Promise<CodexAgentStatus> {
  const entry = (options.resolveEntry || resolveCodexAgentEntry)();
  const settings = readCodexAgentSettings();
  const check = options.checkLogin || checkCodexLogin;
  const login = entry ? await loginProbe.read(modelCacheKey(entry.hostExe), check, check, force, snapshot) : null;
  const available = login?.ok && cache && cache.bin === modelCacheKey(entry?.hostExe) ? cache.models : [];
  return { installed: !!entry, loggedIn: login?.ok === true,
    checkState: !entry ? 'unavailable' : login?.ok ? 'ready' : 'needs-login',
    message: login?.error || '',
    enabled: isNativeTextBridgeEnabled() && settings.enabled, running: isNativeTextBridgeEnabled() && !!handle, baseUrl: isNativeTextBridgeEnabled() ? handle?.baseUrl || '' : '', executablePath: '', resolvedPath: entry?.hostExe || '',
    model: settings.model, reasoningEffort: settings.reasoningEffort, models: available.map(model => model.id), modelOptions: available };
}
export async function refreshCodexAgentModels(force = false, options: Options = {}) {
  const status = await getCodexAgentStatus(options);
  if (!status.loggedIn) return { ok: false as const, error: status.message, status };
  try {
    const entry = (options.resolveEntry || resolveCodexAgentEntry)()!;
    const available = await models(entry, force, options.listModels);
    return { ok: true as const, status: { ...status, models: available.map(model => model.id), modelOptions: available } };
  } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : String(error), status }; }
}
function applyCatalog(enabled: boolean, opened?: QoderAgentServerHandle) {
  mutateCatalog(tx => {
    if (opened) tx.upsertApiKey(CODEX_AGENT_VENDOR_KEY, { apiKey: opened.token, enabled: true });
    tx.upsertVendor({ key: CODEX_AGENT_VENDOR_KEY, name: CODEX_AGENT_VENDOR_SEED.name, enabled,
      authType: 'bearer', authHeader: null, providerKind: 'openai-compatible', baseUrlHint: opened?.baseUrl || CODEX_AGENT_VENDOR_SEED.baseUrl });
    tx.upsertModel({ vendorKey: CODEX_AGENT_VENDOR_KEY, modelKey: CODEX_AGENT_VENDOR_KEY, labelZh: 'Codex 文本（ChatGPT 登录额度）', kind: 'text', enabled });
  });
}
async function start(options: Options = {}) {
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  if (handle) return { ok: true as const };
  if (!(options.resolveEntry || resolveCodexAgentEntry)()) return { ok: false as const, error: '未检测到 Codex CLI，请先通过官方渠道安装并登录，再开启兼容接入。' };
  const result = await refreshCodexAgentModels(false, options);
  if (!result.ok) return { ok: false as const, error: result.error };
  const settings = readCodexAgentSettings();
  if (settings.model && !result.status.models?.includes(settings.model)) return { ok: false as const, error: 'Codex 模型列表中没有当前选定模型，请刷新后重新选择。' };
  const token = settings.token || newQoderAgentToken();
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  const opened = await startQoderAgentServer({ ...options, isAvailable: isNativeTextBridgeEnabled, port: options.port ?? CODEX_AGENT_FIXED_PORT, token,
    backendName: 'Codex', modelKey: CODEX_AGENT_VENDOR_KEY, allowHermesPlaceholder: false,
    resolveEntry: options.resolveEntry || resolveCodexAgentEntry,
    getModel: () => readCodexAgentSettings().model || cache?.models.find(model => model.isDefault)?.id || '',
    getModels: () => cache?.models.map(model => model.id) || [],
    getReasoningEffort: () => readCodexAgentSettings().reasoningEffort,
    runAgent: options.runAgent || (async (entry, prompt, system, onText, signal, timeout, selection, model, messages, effort) => {
      const selected = cache?.models.find(option => option.id === model);
      if (effort && !selected?.supportedReasoningEfforts?.some(option => option.reasoningEffort === effort)) {
        throw new Error('当前模型已不支持选定的推理强度，请刷新后重新选择。');
      }
      return runCodexText(entry.hostExe, prompt, system, onText, signal, timeout, selection, model, undefined,
        codexImageInputs(messages), effort || selected?.defaultReasoningEffort);
    }),
  });
  if (!isNativeTextBridgeEnabled()) { if (opened.ok) await opened.handle.close(); return { ok: false as const, error: nativeTextCompatibilityMessage() }; }
  if (!opened.ok) return opened;
  try {
    applyCatalog(true, opened.handle); writeSettings({ ...settings, token, enabled: true }); handle = opened.handle;
    (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
    return { ok: true as const };
  } catch (error) {
    handle = undefined; await opened.handle.close(); applyCatalog(false);
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
  }
}
export function setCodexAgentEnabled(enabled: boolean, options: Options = {}) {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
    if (!enabled) {
      const opened = handle; handle = undefined; writeSettings({ ...readCodexAgentSettings(), enabled: false }); applyCatalog(false);
      if (opened) await opened.close();
      (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
      return { ok: true as const, status: await getCodexAgentStatus(options, false, true) };
    }
    const result = await start(options);
    if (!result.ok && isNativeTextBridgeEnabled()) { writeSettings({ ...readCodexAgentSettings(), enabled: false }); applyCatalog(false); }
    return { ...result, status: await getCodexAgentStatus(options, false, true) };
  });
}
export function configureCodexAgent(input: { model?: string; reasoningEffort?: string }, options: Options = {}) {
  return serialize(async () => {
    const next = normalizeCodexSettings({ ...readCodexAgentSettings(), ...input });
    const entry = (options.resolveEntry || resolveCodexAgentEntry)();
    let available = cache?.bin === modelCacheKey(entry?.hostExe) ? cache?.models : undefined;
    if (!available) {
      const result = await refreshCodexAgentModels(false, options);
      if (!result.ok) return { ok: false as const, error: result.error };
      available = result.status.modelOptions;
    }
    if (next.model && !available?.some(model => model.id === next.model)) return { ok: false as const, error: 'Codex 模型列表中没有这个模型，请刷新。' };
    const selected = available?.find(model => next.model ? model.id === next.model : model.isDefault);
    const unsupported = next.reasoningEffort && !selected?.supportedReasoningEfforts?.some(option => option.reasoningEffort === next.reasoningEffort);
    if (unsupported && input.reasoningEffort !== undefined) return { ok: false as const, error: '当前模型不支持这个推理强度，请重新选择。' };
    // A deliberate model change may invalidate the previous model's effort.
    const reasoningReset = Boolean(unsupported && input.model !== undefined);
    if (reasoningReset) next.reasoningEffort = '';
    writeSettings(next); return { ok: true as const, reasoningReset };
  });
}
export async function startCodexAgentBackendAtBoot() {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled() || !readCodexAgentSettings().enabled) return;
    const result = await start(); if (!result.ok) { if (isNativeTextBridgeEnabled()) applyCatalog(false); return result.error; }
  });
}
export function stopCodexAgentBackendOnQuit() {
  const opened = handle; handle = undefined; if (opened) void opened.close().catch(() => undefined);
}

/** Stop compatibility transport without changing the user's per-account preference. */
export function suspendCodexAgentBackend(): Promise<void> {
  return serialize(async () => {
    const opened = handle; handle = undefined;
    if (opened) await opened.close();
  });
}
