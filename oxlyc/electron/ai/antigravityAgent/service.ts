import { isNativeTextBridgeEnabled } from '../../settings/nativeTextCompatibility';
import { nativeTextCompatibilityMessage } from '../../shared/legacyNativeTextBridge';
import path from 'node:path';
import { openNativeCliTerminal } from '../nativeCliTerminal';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { mutateCatalog, prepareCatalogApiKey } from '../../catalog/catalogStore';
import { ANTIGRAVITY_AGENT_FIXED_PORT, ANTIGRAVITY_AGENT_VENDOR_KEY, ANTIGRAVITY_AGENT_VENDOR_SEED } from '../../catalog/antigravityAgentVendor';
import { syncGeneralApiRuntimeToMainProfile } from '../hermes/roleProfileSync';
import { startQoderAgentServer, newQoderAgentToken, isQoderAgentToken, type QoderAgentServerHandle, type QoderAgentServerOptions } from '../qoderAgent/chatServer';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import { NativeAccountProbe } from '../nativeAccountProbe';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { nativeDecisionPrompt } from '../nativeDecisionSessions';
import { createAntigravityMcpSessions } from './mcpSessions';
import { checkAntigravityLogin, resolveAntigravityAgentEntry,
  type AntigravityModelOption } from './workerLaunch';
import { antigravityHttpError } from './responseProtocol';

export type AntigravityAgentStatus = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error'; message: string;
  enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string;
  models?: string[]; modelOptions?: AntigravityModelOption[];
};

type Settings = { enabled: boolean; token: string; model: string };
type Options = QoderAgentServerOptions & { checkLogin?: typeof checkAntigravityLogin; resyncProfiles?: () => void };
let handle: QoderAgentServerHandle | undefined;
let mutation: Promise<unknown> = Promise.resolve();
let cache: { bin: string; at: number; models: AntigravityModelOption[] } | undefined;
let pending: { bin: string; promise: Promise<AntigravityModelOption[]> } | undefined;
const loginProbe = new NativeAccountProbe<AntigravityLoginResult>(value => value.loggedIn);
const settingsPath = () => path.join(getSettingsRoot(), 'antigravity-agent.json');
type AntigravityLoginResult = Awaited<ReturnType<typeof checkAntigravityLogin>>;

export function normalizeAntigravitySettings(value: unknown): Settings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return { enabled: input.enabled === true, token: isQoderAgentToken(input.token) ? input.token : '',
    model: typeof input.model === 'string' ? input.model.trim() : '' };
}
export function readAntigravityAgentSettings(): Settings {
  try { return normalizeAntigravitySettings(readJsonFile(settingsPath())); } catch { return normalizeAntigravitySettings(null); }
}
function writeSettings(settings: Settings) { writeJsonFileAtomic(settingsPath(), settings); }

export function resolveAntigravityAgentEntrySafe(): QoderAgentEntry | null {
  return resolveAntigravityAgentEntry();
}

function serialize<T>(action: () => Promise<T>): Promise<T> {
  const result = mutation.then(action, action); mutation = result.catch(() => undefined); return result;
}
const modelCacheKey = (bin: string | undefined) => JSON.stringify([bin, nativeAccountNetworkKey('antigravity')]);
async function models(entry: QoderAgentEntry, force: boolean, check = checkAntigravityLogin) {
  if (pending?.bin === modelCacheKey(entry.hostExe)) return pending.promise;
  if (!force && cache?.bin === modelCacheKey(entry.hostExe) && Date.now() - cache.at < 60_000) return cache.models;
  const key = modelCacheKey(entry.hostExe);
  const promise = check(entry).then(value => {
    if (!value.loggedIn) throw new Error(value.message || 'Antigravity 登录不可用。');
    cache = { bin: key, at: Date.now(), models: value.modelOptions };
    return value.modelOptions;
  });
  pending = { bin: key, promise };
  try { return await promise; } finally { if (pending?.promise === promise) pending = undefined; }
}
export async function getAntigravityAgentStatus(options: Options = {}, force = false, snapshot = false): Promise<AntigravityAgentStatus> {
  const entry = resolveAntigravityAgentEntrySafe();
  const settings = readAntigravityAgentSettings();
  const check = options.checkLogin || checkAntigravityLogin;
  const login = entry ? await loginProbe.read(modelCacheKey(entry.hostExe), check, check, force, snapshot) : null;
  const available = login?.loggedIn && cache && cache.bin === modelCacheKey(entry?.hostExe) ? cache.models : [];
  return { installed: !!entry, loggedIn: login?.loggedIn === true,
    checkState: !entry ? 'unavailable' : login?.loggedIn ? 'ready' : login?.checkState === 'needs-login' ? 'needs-login' : 'error',
    message: login?.message || '',
    enabled: isNativeTextBridgeEnabled() && settings.enabled, running: isNativeTextBridgeEnabled() && !!handle, baseUrl: isNativeTextBridgeEnabled() ? handle?.baseUrl || '' : '', executablePath: '', resolvedPath: entry?.hostExe || '',
    model: settings.model, models: available.map(model => model.id), modelOptions: available };
}
export async function refreshAntigravityAgentModels(force = false, options: Options = {}) {
  const status = await getAntigravityAgentStatus(options);
  if (!status.installed) return { ok: false as const, error: status.message, status };
  try {
    const available = await models(resolveAntigravityAgentEntrySafe()!, force, options.checkLogin);
    return { ok: true as const, status: { ...status, loggedIn: true, models: available.map(model => model.id), modelOptions: available } };
  } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : String(error), status }; }
}
async function applyCatalog(enabled: boolean, opened?: QoderAgentServerHandle) {
  const preparedKey = opened ? await prepareCatalogApiKey(ANTIGRAVITY_AGENT_VENDOR_KEY, { apiKey: opened.token, enabled: true }) : null;
  if (enabled && !isNativeTextBridgeEnabled()) throw new Error(nativeTextCompatibilityMessage());
  mutateCatalog(tx => {
    if (preparedKey) tx.upsertApiKey(preparedKey);
    tx.upsertVendor({ key: ANTIGRAVITY_AGENT_VENDOR_KEY, name: ANTIGRAVITY_AGENT_VENDOR_SEED.name, enabled,
      authType: 'bearer', authHeader: null, providerKind: 'openai-compatible', baseUrlHint: opened?.baseUrl || ANTIGRAVITY_AGENT_VENDOR_SEED.baseUrl });
    tx.upsertModel({ vendorKey: ANTIGRAVITY_AGENT_VENDOR_KEY, modelKey: ANTIGRAVITY_AGENT_VENDOR_KEY,
      labelZh: 'Antigravity 文本（登录额度）', kind: 'text', enabled });
  });
}
async function start(options: Options = {}) {
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  if (handle) return { ok: true as const };
  if (!(options.resolveEntry || resolveAntigravityAgentEntrySafe)()) return { ok: false as const, error: '未检测到 Antigravity CLI，请先通过官方渠道安装并登录，再开启兼容接入。' };
  const result = await refreshAntigravityAgentModels(false, options);
  if (!result.ok) return { ok: false as const, error: result.error };
  const settings = readAntigravityAgentSettings();
  if (settings.model && !result.status.models?.includes(settings.model)) return { ok: false as const, error: 'Antigravity 模型列表中没有当前选定模型，请刷新后重新选择。' };
  const token = settings.token || newQoderAgentToken();
  const sessions = createAntigravityMcpSessions();
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  const opened = await startQoderAgentServer({ ...options, isAvailable: isNativeTextBridgeEnabled, port: options.port ?? ANTIGRAVITY_AGENT_FIXED_PORT, token,
    backendName: 'Antigravity', modelKey: ANTIGRAVITY_AGENT_VENDOR_KEY, allowHermesPlaceholder: false,
    deferStreamHeaders: true, formatError: antigravityHttpError,
    resolveEntry: options.resolveEntry || resolveAntigravityAgentEntrySafe,
    getModel: () => readAntigravityAgentSettings().model,
    getModels: () => cache?.models.map(model => model.id) || [],
    runAgent: options.runAgent || ((entry, prompt, system, onText, signal, timeout, selection, model, messages = [], effort, observer) =>
      sessions.run(entry, nativeDecisionPrompt(messages, prompt), system, onText, signal, timeout, selection, model, messages, effort, observer)),
    onClose: async () => { await sessions.close(); await options.onClose?.(); },
  });
  if (!isNativeTextBridgeEnabled()) { if (opened.ok) await opened.handle.close(); return { ok: false as const, error: nativeTextCompatibilityMessage() }; }
  if (!opened.ok) return opened;
  try {
    await applyCatalog(true, opened.handle); writeSettings({ ...settings, token, enabled: true }); handle = opened.handle;
  } catch (error) {
    handle = undefined; await closeWithTimeout(opened.handle); if (isNativeTextBridgeEnabled()) await applyCatalog(false);
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
  }
  // Profile 同步是容错旁路（roleProfileSync 的既定口径）：失败只记日志，绝不回滚已经起好的后端，
  // 否则会留下"设置说开、目录说关、服务还活着"的三态不一致。
  try { (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)(); }
  catch (error) { console.warn('[antigravity-agent] 主配置同步失败，后端保持开启：', error instanceof Error ? error.message : error); }
  return { ok: true as const };
}
/** close 里任何一步挂死都不能把监听口永久漏出去：给 5 秒上限，超时就放弃等待。 */
async function closeWithTimeout(handle: QoderAgentServerHandle): Promise<void> {
  await Promise.race([handle.close().catch(() => undefined), new Promise<void>(resolve => { setTimeout(resolve, 5000); })]);
}
export function setAntigravityAgentEnabled(enabled: boolean, options: Options = {}) {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
    if (!enabled) {
      const opened = handle; handle = undefined; writeSettings({ ...readAntigravityAgentSettings(), enabled: false }); await applyCatalog(false);
      if (opened) await closeWithTimeout(opened);
      (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
      return { ok: true as const, status: await getAntigravityAgentStatus(options, false, true) };
    }
    const result = await start(options);
    if (!result.ok && isNativeTextBridgeEnabled()) { writeSettings({ ...readAntigravityAgentSettings(), enabled: false }); await applyCatalog(false); }
    return { ...result, status: await getAntigravityAgentStatus(options, false, true) };
  });
}
export function configureAntigravityAgent(input: { model?: string; reasoningEffort?: string }, options: Options = {}) {
  return serialize(async () => {
    // agy 的档位只体现在模型名上，独立 --effort 对它支持的多数模型会被拒（实测），所以这里不接受设置。
    if (input.reasoningEffort !== undefined) return { ok: false as const, error: 'Antigravity 的推理强度由模型名决定，请改选模型。' };
    const next = normalizeAntigravitySettings({ ...readAntigravityAgentSettings(), ...input });
    const entry = resolveAntigravityAgentEntrySafe();
    let available = entry && cache?.bin === modelCacheKey(entry.hostExe) ? cache?.models : undefined;
    if (!available) {
      const result = await refreshAntigravityAgentModels(false, options);
      if (!result.ok) return { ok: false as const, error: result.error };
      available = result.status.modelOptions;
    }
    if (next.model && !available?.some(model => model.id === next.model)) return { ok: false as const, error: 'Antigravity 模型列表中没有这个模型，请刷新。' };
    writeSettings(next); return { ok: true as const };
  });
}
/**
 * agy 的登录只能在自己的交互式界面里完成（会开浏览器），无法像 Codex 那样 `agy login` 一把跑完。
 * 所以这里只替用户开一个终端窗口，凭据不经 oxlyc。非 Windows 直接给人话指引。
 */
export async function openAntigravitySignIn(): Promise<{ ok: boolean; error?: string }> {
  const entry = resolveAntigravityAgentEntrySafe();
  if (!entry) return { ok: false, error: '未检测到 Antigravity CLI，请先通过官方渠道安装并登录，再刷新检测。' };
  return openNativeCliTerminal(entry.hostExe, 'antigravity', 'agy');
}
export async function startAntigravityAgentBackendAtBoot() {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled() || !readAntigravityAgentSettings().enabled) return;
    const result = await start(); if (!result.ok) { if (isNativeTextBridgeEnabled()) await applyCatalog(false); return result.error; }
  });
}
export function stopAntigravityAgentBackendOnQuit() {
  const opened = handle; handle = undefined; if (opened) void opened.close().catch(() => undefined);
}

/** Stop compatibility transport without changing the user's per-account preference. */
export function suspendAntigravityAgentBackend(): Promise<void> {
  return serialize(async () => {
    const opened = handle; handle = undefined;
    if (opened) await opened.close();
  });
}
