import { isNativeTextBridgeEnabled } from '../../settings/nativeTextCompatibility';
import { nativeTextCompatibilityMessage } from '../../shared/legacyNativeTextBridge';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { mutateCatalog, prepareCatalogApiKey } from '../../catalog/catalogStore';
import { WORKBUDDY_AGENT_FIXED_PORT, WORKBUDDY_AGENT_VENDOR_KEY, WORKBUDDY_AGENT_VENDOR_SEED } from '../../catalog/workbuddyAgentVendor';
import { syncGeneralApiRuntimeToMainProfile } from '../hermes/roleProfileSync';
import { startQoderAgentServer, newQoderAgentToken, isQoderAgentToken, type QoderAgentServerHandle, type QoderAgentServerOptions } from '../qoderAgent/chatServer';
import { discoverWorkBuddyPaths, discoveredWorkBuddyPaths, isLegacyWorkBuddySelection, readWorkBuddyInstallationHint, rememberWorkBuddyInstallation, resolveWorkBuddyEntry, type WorkBuddyEntry } from './installationDiscovery';
import { ensureNativeCli } from '../nativeCliInstall';
import { runWorkBuddyAcpText, WORKBUDDY_AGENT_MODEL_KEY, type WorkBuddyLoginState } from './workerLaunch';
import { checkOfficialCodeBuddyLogin as checkWorkBuddyLogin, resetAccountInventory } from './officialSdk';
import { NativeAccountProbe } from '../nativeAccountProbe';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { nativeDecisionPrompt } from '../nativeDecisionSessions';
import { QoderContinuousSessions } from '../qoderAgent/continuousSession';

export type WorkBuddySettings = { enabled: boolean; token: string; executablePath: string; model: string; reasoningEffort: string };
export type WorkBuddyAgentStatus = WorkBuddyLoginState & { enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string; reasoningEffort: string };
type Options = QoderAgentServerOptions & { probe?: typeof checkWorkBuddyLogin; resyncProfiles?: () => void };
let handle: QoderAgentServerHandle | undefined;
let mutation: Promise<unknown> = Promise.resolve();
const loginProbe = new NativeAccountProbe<WorkBuddyLoginState>(value => value.loggedIn);
const settingsPath = () => path.join(getSettingsRoot(), 'workbuddy-agent.json');
let restoreAttempt: { key: string; at: number; error?: string } | undefined;

export function invalidateWorkBuddyAccount(): void {
  loginProbe.invalidate();
}

export function normalizeWorkBuddySettings(value: unknown): WorkBuddySettings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return { enabled: input.enabled === true, token: isQoderAgentToken(input.token) ? input.token : '',
    executablePath: typeof input.executablePath === 'string' ? input.executablePath.trim() : '',
    model: typeof input.model === 'string' && input.model.trim() ? input.model.trim() : 'auto',
    reasoningEffort: typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : '' };
}
export function readWorkBuddySettings(): WorkBuddySettings {
  try { return normalizeWorkBuddySettings(readJsonFile(settingsPath())); } catch { return normalizeWorkBuddySettings(null); }
}
function writeSettings(settings: WorkBuddySettings) { writeJsonFileAtomic(settingsPath(), settings); }
function resolveSavedEntry(executablePath: string) {
  if (executablePath && !isLegacyWorkBuddySelection(executablePath)) return resolveWorkBuddyEntry(executablePath);
  const entry = resolveWorkBuddyEntry(executablePath, discoveredWorkBuddyPaths());
  if (entry) return entry;
  const hint = readWorkBuddyInstallationHint(getSettingsRoot());
  return hint && !isLegacyWorkBuddySelection(hint) ? resolveWorkBuddyEntry(hint) : null;
}
export function resolveConfiguredWorkBuddyEntry() { return resolveSavedEntry(readWorkBuddySettings().executablePath); }
export async function discoverConfiguredWorkBuddyEntry(force = false) {
  const selected = readWorkBuddySettings().executablePath;
  if (selected && !isLegacyWorkBuddySelection(selected)) return resolveSavedEntry(selected);
  await discoverWorkBuddyPaths(force);
  return resolveConfiguredWorkBuddyEntry();
}
export async function prepareWorkBuddyCli() {
  await discoverConfiguredWorkBuddyEntry();
  const selected = readWorkBuddySettings().executablePath;
  const entry = await ensureNativeCli('workbuddy', resolveConfiguredWorkBuddyEntry, isLegacyWorkBuddySelection(selected) ? '' : selected);
  if (!selected) rememberWorkBuddyInstallation(getSettingsRoot(), entry);
  return entry;
}
function serialize<T>(action: () => Promise<T>): Promise<T> {
  const result = mutation.then(action, action);
  mutation = result.catch(() => undefined);
  return result;
}
function probe(entry: WorkBuddyEntry | null, force: boolean, check = checkWorkBuddyLogin, snapshot = false): Promise<WorkBuddyLoginState> {
  return loginProbe.read(JSON.stringify([entry, nativeAccountNetworkKey('workbuddy')]), check, () => check(entry), force, snapshot);
}
function modelEfforts(login: WorkBuddyLoginState, model: string) {
  return (model === 'auto' ? login.reasoningEfforts : login.modelOptions?.find(option => option.id === model)?.reasoningEfforts) ?? [];
}
const unsupportedEffort = '当前 WorkBuddy 模型不支持这个推理强度，请刷新模型列表或选择自动。';
export async function getWorkBuddyAgentStatus(force = false, options: Options = {}, snapshot = false): Promise<WorkBuddyAgentStatus> {
  const entry = options.resolveEntry ? options.resolveEntry() : await discoverConfiguredWorkBuddyEntry(force);
  const settings = readWorkBuddySettings();
  if (!options.resolveEntry && !settings.executablePath) rememberWorkBuddyInstallation(getSettingsRoot(), entry);
  const login = await probe(entry, force, options.probe, snapshot);
  return { ...login, reasoningEfforts: modelEfforts(login, settings.model), enabled: isNativeTextBridgeEnabled() && settings.enabled, running: isNativeTextBridgeEnabled() && !!handle,
    baseUrl: isNativeTextBridgeEnabled() ? handle?.baseUrl || '' : '', executablePath: settings.executablePath, resolvedPath: entry?.runtimeScript || entry?.hostExe || '', model: settings.model, reasoningEffort: settings.reasoningEffort };
}
/** Account refresh is also used by native canvas; it must never start a text bridge. */
export function refreshWorkBuddyAgentStatus(options: Options = {}): Promise<WorkBuddyAgentStatus> {
  return getWorkBuddyAgentStatus(true, options);
}
async function applyCatalog(enabled: boolean, opened?: QoderAgentServerHandle) {
  const preparedKey = opened ? await prepareCatalogApiKey(WORKBUDDY_AGENT_VENDOR_KEY, { apiKey: opened.token, enabled: true }) : null;
  if (enabled && !isNativeTextBridgeEnabled()) throw new Error(nativeTextCompatibilityMessage());
  mutateCatalog(tx => {
    if (preparedKey) tx.upsertApiKey(preparedKey);
    tx.upsertVendor({ key: WORKBUDDY_AGENT_VENDOR_KEY, name: WORKBUDDY_AGENT_VENDOR_SEED.name, enabled,
      authType: 'bearer', authHeader: null, providerKind: 'openai-compatible',
      baseUrlHint: opened?.baseUrl || WORKBUDDY_AGENT_VENDOR_SEED.baseUrl });
    tx.upsertModel({ vendorKey: WORKBUDDY_AGENT_VENDOR_KEY, modelKey: WORKBUDDY_AGENT_MODEL_KEY,
      labelZh: 'WorkBuddy 文本（登录额度）', kind: 'text', enabled });
  });
}
async function start(options: Options = {}) {
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  if (handle) return { ok: true as const };
  const entry = options.resolveEntry ? options.resolveEntry() : await discoverConfiguredWorkBuddyEntry();
  if (!options.resolveEntry && !readWorkBuddySettings().executablePath) rememberWorkBuddyInstallation(getSettingsRoot(), entry);
  if (!entry) return { ok: false as const, error: '未检测到官方 CodeBuddy CLI，请先通过官方渠道安装并登录，再开启兼容接入。' };
  const login = await probe(entry, false, options.probe);
  if (!login.loggedIn) return { ok: false as const, error: login.message };
  const settings = readWorkBuddySettings();
  if (login.models?.length && !login.models.includes(settings.model)) return { ok: false as const, error: 'WorkBuddy 已不支持当前选定模型，请刷新后重新选择。' };
  const token = settings.token || newQoderAgentToken();
  const sessions = new QoderContinuousSessions({ label: 'WorkBuddy', runWorker: runWorkBuddyAcpText, runtimeKey: () => nativeAccountNetworkKey('workbuddy') });
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  const result = await startQoderAgentServer({ ...options, isAvailable: isNativeTextBridgeEnabled, port: options.port ?? WORKBUDDY_AGENT_FIXED_PORT,
    token, backendName: 'WorkBuddy', modelKey: WORKBUDDY_AGENT_MODEL_KEY, allowHermesPlaceholder: false,
    runAgent: options.runAgent || (async (entry, prompt, system, onText, signal, timeout, selection, model, messages = [], effort, observer) => {
      if (effort && !modelEfforts(await probe(entry, false, options.probe, true), model || 'auto').includes(effort)) {
        throw new Error(unsupportedEffort);
      }
      return sessions.run(entry, nativeDecisionPrompt(messages, prompt), system, onText, signal, timeout, selection, model, messages, effort, observer);
    }),
    onClose: async () => { await sessions.close(); await options.onClose?.(); },
    resolveEntry: options.resolveEntry || resolveConfiguredWorkBuddyEntry,
    getModel: options.getModel || (() => readWorkBuddySettings().model),
    // A task validates against the inventory already loaded by startup/refresh.
    // A 30-second cache age must not launch login + SDK catalog workers before
    // every music stage. Explicit refresh still obtains a fresh inventory.
    getModels: options.getModels || (async () => (await getWorkBuddyAgentStatus(false, options, true)).models || []),
    getReasoningEffort: options.getReasoningEffort || (() => readWorkBuddySettings().reasoningEffort) });
  if (!isNativeTextBridgeEnabled()) { if (result.ok) await result.handle.close(); return { ok: false as const, error: nativeTextCompatibilityMessage() }; }
  if (!result.ok) return result;
  try {
    await applyCatalog(true, result.handle);
    writeSettings({ ...settings, token, enabled: true });
    handle = result.handle;
    // Availability does not change the user's default or per-role API choices.
    (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
    return { ok: true as const };
  } catch (error) {
    handle = undefined;
    await result.handle.close();
    if (isNativeTextBridgeEnabled()) await applyCatalog(false);
    return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
  }
}
export function setWorkBuddyAgentEnabled(enabled: boolean, options: Options = {}) {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
    if (!enabled) {
      const opened = handle; handle = undefined;
      writeSettings({ ...readWorkBuddySettings(), enabled: false });
      await applyCatalog(false);
      if (opened) await opened.close();
      (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
      return { ok: true as const, status: await getWorkBuddyAgentStatus(false, options, true) };
    }
    const result = await start(options);
    if (!result.ok && isNativeTextBridgeEnabled()) { writeSettings({ ...readWorkBuddySettings(), enabled: false }); await applyCatalog(false); }
    return { ...result, status: await getWorkBuddyAgentStatus(false, options, true) };
  });
}
/** A path-only change must not start the SDK, inspect a login or alter model preferences. */
export function saveWorkBuddyExecutablePath(executablePath: string) {
  return configureWorkBuddyAgent({ executablePath });
}
export function configureWorkBuddyAgent(input: { executablePath?: string; model?: string; reasoningEffort?: string }, options: Options = {}) {
  return serialize(async () => {
    const current = readWorkBuddySettings();
    const next = normalizeWorkBuddySettings({ ...current, ...input });
    if (input.executablePath !== undefined && next.executablePath && isLegacyWorkBuddySelection(next.executablePath)) {
      return { ok: false as const, error: '请选择官方 CodeBuddy CLI，无法使用 WorkBuddy 桌面程序或内置脚本。' };
    }
    const pathOnly = input.executablePath !== undefined && input.model === undefined && input.reasoningEffort === undefined;
    let entry = pathOnly && !next.executablePath ? null : options.resolveEntry ? options.resolveEntry() : resolveSavedEntry(next.executablePath);
    if (!entry && !pathOnly && !next.executablePath && !options.resolveEntry) { await discoverWorkBuddyPaths(); entry = resolveSavedEntry(''); }
    if (!entry && next.executablePath) return { ok: false as const, error: '没有找到官方 CodeBuddy CLI，请检查路径或恢复自动检测。' };
    if (!pathOnly && (input.model !== undefined || next.reasoningEffort)) {
      const login = await probe(entry, false, options.probe, true);
      if (!login.loggedIn || !login.models?.includes(next.model)) return { ok: false as const, error: login.message || 'CLI 模型列表中没有这个模型，请刷新。' };
      if (next.reasoningEffort && !modelEfforts(login, next.model).includes(next.reasoningEffort)) {
        if (input.reasoningEffort !== undefined || next.model === current.model) return { ok: false as const, error: unsupportedEffort };
        // A model-only change cannot carry an unsupported preference across models.
        next.reasoningEffort = '';
      }
    }
    writeSettings(next);
    if (input.executablePath !== undefined) {
      invalidateWorkBuddyAccount();
      resetAccountInventory();
      restoreAttempt = undefined;
    }
    if (!options.resolveEntry && !next.executablePath) rememberWorkBuddyInstallation(getSettingsRoot(), entry);
    return { ok: true as const };
  });
}
/** Recover an enabled account after a failed boot. Picker reads share the
 * lifecycle queue and a cooldown; an explicit refresh can retry immediately. */
export function restoreWorkBuddyAgentBackend(force = false, options: Options = {}): Promise<string | undefined> {
  return serialize(async () => {
    const settings = readWorkBuddySettings();
    if (!isNativeTextBridgeEnabled() || !settings.enabled || handle) return;
    const key = JSON.stringify([getSettingsRoot(), settings.executablePath, settings.model, settings.reasoningEffort, nativeAccountNetworkKey('workbuddy')]);
    if (!force && restoreAttempt?.key === key && Date.now() - restoreAttempt.at < 30_000) return restoreAttempt.error;
    restoreAttempt = { key, at: Date.now() };
    const result = await start(options).catch(() => ({ ok: false as const, error: 'WorkBuddy 接入启动失败，请在模型设置中刷新检测' }));
    if (!result.ok) { if (isNativeTextBridgeEnabled()) await applyCatalog(false); restoreAttempt.error = result.error; return result.error; }
  });
}
export function startWorkBuddyAgentBackendAtBoot(): Promise<string | undefined> {
  return restoreWorkBuddyAgentBackend(true);
}
export function stopWorkBuddyAgentBackendOnQuit() {
  const opened = handle; handle = undefined;
  if (opened) void opened.close().catch(() => undefined);
}

/** Stop compatibility transport without changing the user's per-account preference. */
export function suspendWorkBuddyAgentBackend(): Promise<void> {
  return serialize(async () => {
    const opened = handle; handle = undefined;
    if (opened) await opened.close();
  });
}
