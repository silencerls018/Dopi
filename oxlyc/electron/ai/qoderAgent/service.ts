import { isNativeTextBridgeEnabled } from '../../settings/nativeTextCompatibility';
import { nativeTextCompatibilityMessage } from '../../shared/legacyNativeTextBridge';
// Qoder account availability and loopback endpoint lifecycle, like WorkBuddy/Codex.
// Register the endpoint before refreshing the main runtime from existing selections.
// Enabling/disabling an account never assigns models to departments or BOTs.
// Keep its port and token stable so saved selections remain usable across restarts.
import path from "node:path";

import { readJsonFile, writeJsonFileAtomic } from "../../jsonFile";
import { getSettingsRoot } from "../../settings/settingsRoot";
import { mutateCatalog, prepareCatalogApiKey, readCatalog } from "../../catalog/catalogStore";
import { syncGeneralApiRuntimeToMainProfile } from "../hermes/roleProfileSync";
import { QODER_AGENT_MODEL_KEY, resolveQoderAgentEntry, checkQoderAgentLogin, type QoderAgentEntry, type QoderAgentLoginState } from "./workerLaunch";
import { QODER_AGENT_VENDOR_KEY, isQoderAgentToken, newQoderAgentToken, startQoderAgentServer, type QoderAgentServerHandle, type QoderAgentServerOptions } from "./chatServer";
import { discoverQoderPaths } from './installationDiscovery';
import { NativeAccountProbe } from '../nativeAccountProbe';
import { nativeAccountGuard } from '../nativeAccountGuard';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';

const loginProbe = new NativeAccountProbe<QoderAgentLoginState>(value => value.loggedIn && !!value.models?.length);
let currentGuard = nativeAccountGuard('qoder');
function probeLogin(entry: QoderAgentEntry | null, force = false, snapshot = false, check = checkQoderAgentLogin) {
  const guard = nativeAccountGuard('qoder');
  if (currentGuard !== guard) {
    loginProbe.invalidate();
    currentGuard = guard;
  }
  return loginProbe.read(JSON.stringify([entry, nativeAccountNetworkKey('qoder')]), check, () => check(entry), force, snapshot)
    .then(value => { guard(); return value; });
}

export type QoderAgentSettings = { enabled: boolean; token: string; executablePath: string; model: string; reasoningEffort: string };

const DEFAULT_SETTINGS: QoderAgentSettings = { enabled: false, token: "", executablePath: '', model: 'Auto', reasoningEffort: '' };

export function qoderAgentSettingsPath(): string {
  return path.join(getSettingsRoot(), "qoder-agent.json");
}

export function normalizeQoderAgentSettings(value: unknown): QoderAgentSettings {
  const input = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    enabled: input.enabled === true,
    token: isQoderAgentToken(input.token) ? input.token : "",
    executablePath: typeof input.executablePath === 'string' ? input.executablePath.trim() : '',
    model: typeof input.model === 'string' && input.model.trim() ? input.model.trim() : 'Auto',
    reasoningEffort: typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : '',
  };
}

export function readQoderAgentSettings(): QoderAgentSettings {
  try {
    return normalizeQoderAgentSettings(readJsonFile(qoderAgentSettingsPath()));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function writeQoderAgentSettings(value: unknown): QoderAgentSettings {
  const next = normalizeQoderAgentSettings(value);
  writeJsonFileAtomic(qoderAgentSettingsPath(), next);
  return next;
}

/**
 * 端点 token 首次开启时生成、之后一直复用。
 * 为什么不能每次启动重随机：它会经 syncApiRuntimeToProfile 落盘进各角色 Profile 的 .env，
 * 而部门 Profile 只在被同步时才重写——换 token 等于给没同步到的角色留一把作废钥匙，
 * 表现就是一道「API Key 无效 / HTTP 401」。
 */
export function ensureQoderAgentToken(): string {
  const current = readQoderAgentSettings();
  if (current.token || !isNativeTextBridgeEnabled()) return current.token;
  return writeQoderAgentSettings({ ...current, token: newQoderAgentToken() }).token;
}

export function resolveConfiguredQoderEntry(): QoderAgentEntry | null {
  return resolveQoderAgentEntry(process.env, undefined, readQoderAgentSettings().executablePath);
}
export async function discoverConfiguredQoderEntry(force = false) {
  const selected = readQoderAgentSettings().executablePath;
  if (selected) return resolveQoderAgentEntry(process.env, undefined, selected);
  await discoverQoderPaths(force);
  return resolveConfiguredQoderEntry();
}
export async function prepareQoderCli() {
  await discoverConfiguredQoderEntry();
  const { ensureNativeCli } = await import('../nativeCliInstall');
  return ensureNativeCli('qoder', resolveConfiguredQoderEntry, readQoderAgentSettings().executablePath);
}

/** Path changes do not probe login, launch the CLI or change model preferences. */
export function saveQoderExecutablePath(executablePath: string) {
  return configureQoderAgent({ executablePath });
}
type QoderConfiguration = { executablePath?: string; model?: string; reasoningEffort?: string };
function modelEfforts(login: QoderAgentLoginState, model: string) {
  return login.modelEfforts?.find(choice => choice.name === model)?.reasoningEfforts ?? [];
}
export function configureQoderAgent(input: QoderConfiguration) {
  return serialize(() => applyQoderConfiguration(input));
}
async function applyQoderConfiguration(input: QoderConfiguration) {
  const current = readQoderAgentSettings();
  const next = normalizeQoderAgentSettings({ ...current, ...input });
  if (next.executablePath && (!path.isAbsolute(next.executablePath) || !/^(qoder(?: cn)?|qodercli)\.exe$/i.test(path.basename(next.executablePath)))) {
    return { ok: false as const, error: '请选择 Qoder.exe、Qoder CN.exe 或 qodercli.exe 的完整路径。' };
  }
  const pathOnly = input.executablePath !== undefined && input.model === undefined && input.reasoningEffort === undefined;
  let entry = pathOnly && !next.executablePath ? null : resolveQoderAgentEntry(process.env, undefined, next.executablePath);
  if (!entry && !pathOnly && !next.executablePath) { await discoverQoderPaths(); entry = resolveQoderAgentEntry(); }
  if (!entry && next.executablePath) return { ok: false as const, error: '未找到可用的 Qoder 入口，请选择 Qoder.exe、Qoder CN.exe 或 qodercli.exe。' };
  if (!pathOnly && (input.model !== undefined || next.reasoningEffort)) {
    const probe = await probeLogin(entry, false, true);
    if (!probe.loggedIn || !probe.models?.includes(next.model)) {
      return { ok: false as const, error: probe.message || '当前账号的模型列表中没有这个模型，请刷新列表。' };
    }
    if (next.reasoningEffort && !modelEfforts(probe, next.model).includes(next.reasoningEffort)) {
      if (input.reasoningEffort !== undefined || next.model === current.model) {
        return { ok: false as const, error: '当前 Qoder 模型不支持所选推理强度，请刷新列表或选择自动。' };
      }
      next.reasoningEffort = '';
    }
  }
  writeQoderAgentSettings(next);
  if (input.executablePath !== undefined) loginProbe.invalidate();
  return { ok: true as const };
}

export const QODER_AGENT_VENDOR_NAME = "Qoder（本机登录额度）";

/** 把接入三件套写进 catalog（一次事务）。baseUrl/token 为空 = 只置灰，供关闭路径复用。 */
async function applyQoderAgentCatalog(input: { enabled: boolean; baseUrl?: string; token?: string }): Promise<void> {
  const preparedKey = input.baseUrl && input.token
    ? await prepareCatalogApiKey(QODER_AGENT_VENDOR_KEY, { apiKey: input.token, enabled: true })
    : null;
  if (input.enabled && !isNativeTextBridgeEnabled()) throw new Error(nativeTextCompatibilityMessage());
  mutateCatalog((tx) => {
    if (preparedKey) tx.upsertApiKey(preparedKey);
    tx.upsertVendor({
      key: QODER_AGENT_VENDOR_KEY,
      name: QODER_AGENT_VENDOR_NAME,
      enabled: input.enabled,
      // bearer 而非 none：none 会让 authHeaders() 短路成 {}，token 发不出来 → 端点 401。
      // 免 Key 的体验由上面那句 upsertApiKey 保证（token 由 app 自生成自存储，用户看不见），
      // 不是由 authType 放弃鉴权——放弃鉴权等于把本机额度对任意本机进程敞开。
      authType: "bearer",
      authHeader: null,
      providerKind: "openai-compatible",
      baseUrlHint: input.baseUrl || "",
    });
    tx.upsertModel({
      vendorKey: QODER_AGENT_VENDOR_KEY,
      modelKey: QODER_AGENT_MODEL_KEY,
      labelZh: QODER_AGENT_VENDOR_NAME,
      kind: "text",
      enabled: input.enabled,
    });
  });
}

let handle: QoderAgentServerHandle | undefined;
let mutation: Promise<unknown> = Promise.resolve();
function serialize<T>(action: () => Promise<T>): Promise<T> {
  const result = mutation.then(action, action); mutation = result.catch(() => undefined); return result;
}

export type QoderAgentStatus = QoderAgentLoginState & {
  enabled: boolean;
  running: boolean;
  baseUrl: string;
  executablePath: string;
  resolvedPath: string;
  model: string;
  reasoningEffort: string;
  reasoningEfforts?: string[];
};

export type StartQoderAgentOptions = QoderAgentServerOptions & {
  /** Refresh the main runtime from existing selections; never assign department models. */
  resyncProfiles?: () => void;
};

/**
 * 起后端并接入 catalog。已起则幂等返回现状。
 * 失败时只把 catalog 里的供应商置灰，保留用户已选模型以便明确报错，不偷偷回退。
 */
export async function startQoderAgentBackend(
  options: StartQoderAgentOptions = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  if (handle) return { ok: true };
  const entry = options.resolveEntry ? options.resolveEntry() : await discoverConfiguredQoderEntry();
  if (!entry) return { ok: false, error: '未检测到 Qoder CLI，请先通过官方渠道安装并登录，再开启兼容接入。' };
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  const started = await startQoderAgentServer({ ...options, isAvailable: isNativeTextBridgeEnabled, token: options.token || ensureQoderAgentToken(),
    resolveEntry: options.resolveEntry || resolveConfiguredQoderEntry,
    getModel: options.getModel || (() => readQoderAgentSettings().model),
    getModels: options.getModels || (async () => (await getQoderAgentStatus()).models || []),
    getReasoningEffort: options.getReasoningEffort || (() => readQoderAgentSettings().reasoningEffort) });
  if (!isNativeTextBridgeEnabled()) { if (started.ok) await started.handle.close(); return { ok: false, error: nativeTextCompatibilityMessage() }; }
  if (!started.ok) {
    await applyQoderAgentCatalog({ enabled: false });
    options.resyncProfiles?.();
    return { ok: false, error: started.error };
  }
  const opened = started.handle;
  try {
    await applyQoderAgentCatalog({ enabled: true, baseUrl: opened.baseUrl, token: opened.token });
    handle = opened;
    (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
    return { ok: true };
  } catch (error) {
    handle = undefined;
    await opened.close().catch(() => undefined);
    if (isNativeTextBridgeEnabled()) await applyQoderAgentCatalog({ enabled: false });
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 关后端：先置灰再关监听，避免中途有人拿到一个即将失效的选择项。 */
export async function stopQoderAgentBackend(
  options: { resyncProfiles?: () => void } = {},
): Promise<void> {
  const opening = handle;
  handle = undefined;
  if (isNativeTextBridgeEnabled()) await applyQoderAgentCatalog({ enabled: false });
  if (opening) await opening.close().catch(() => undefined);
  if (isNativeTextBridgeEnabled()) (options.resyncProfiles || syncGeneralApiRuntimeToMainProfile)();
}

/** 设置页开关：写盘 + 起/停。返回失败原话给 UI 直接显示。 */
async function changeQoderAgentEnabled(
  enabled: boolean,
  options: StartQoderAgentOptions = {},
): Promise<{ ok: true; status: QoderAgentStatus } | { ok: false; error: string }> {
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  // 合并写：只给 {enabled} 会让 normalize 把已存的 token 清成空串，下次启动就换了一把钥匙。
  writeQoderAgentSettings({ ...readQoderAgentSettings(), enabled });
  // 状态里的登录探针要 spawn 真进程，所以跟随起停用的 resolveEntry 一起注入——
  // 传 () => null 即完全不探针（探针会自己判定「未安装」）。
  if (!enabled) {
    await stopQoderAgentBackend(options);
    return { ok: true, status: await getQoderAgentStatus(options.resolveEntry) };
  }
  const started = await startQoderAgentBackend(options);
  if (!started.ok) return started;
  return { ok: true, status: await getQoderAgentStatus(options.resolveEntry) };
}

export function setQoderAgentEnabled(enabled: boolean, options: StartQoderAgentOptions = {}) {
  return serialize(() => changeQoderAgentEnabled(enabled, options));
}

/** Start only when the persisted account switch is enabled. */
export async function startQoderAgentBackendAtBoot(
  options: StartQoderAgentOptions = {},
): Promise<string | undefined> {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled() || !readQoderAgentSettings().enabled) return undefined;
    const started = await startQoderAgentBackend(options);
    return started.ok ? undefined : started.error;
  });
}

export function stopQoderAgentBackendOnQuit(): void {
  const opening = handle;
  handle = undefined;
  if (opening) void opening.close().catch(() => undefined);
}

export function isQoderAgentRunning(): boolean {
  return isNativeTextBridgeEnabled() && Boolean(handle);
}

/** 状态：开关 + 是否在听 + 登录态（探针要 spawn，故只在调用时算）。 */
export async function getQoderAgentStatus(
  resolveEntry?: () => QoderAgentEntry | null,
  force = false,
  snapshot = false,
): Promise<QoderAgentStatus> {
  const entry = resolveEntry ? resolveEntry() : await discoverConfiguredQoderEntry(force);
  const settings = readQoderAgentSettings();
  const login = await probeLogin(entry, force, snapshot);
  return {
    enabled: isNativeTextBridgeEnabled() && settings.enabled,
    executablePath: settings.executablePath,
    resolvedPath: entry?.hostExe || '',
    model: settings.model,
    reasoningEffort: settings.reasoningEffort,
    reasoningEfforts: modelEfforts(login, settings.model),
    running: isQoderAgentRunning(),
    baseUrl: isNativeTextBridgeEnabled() ? handle?.baseUrl || "" : "",
    ...login,
  };
}

/** 供 IPC/诊断读取当前 catalog 接入态（不写）。 */
export function readQoderAgentCatalogState(): { enabled: boolean; baseUrlHint: string } {
  if (!isNativeTextBridgeEnabled()) return { enabled: false, baseUrlHint: "" };
  const catalog = readCatalog();
  const vendor = catalog.vendors.find((item) => item.key === QODER_AGENT_VENDOR_KEY);
  return { enabled: Boolean(vendor?.enabled), baseUrlHint: String(vendor?.baseUrlHint || "") };
}

/** Stop compatibility transport without changing the user's per-account preference. */
export function suspendQoderAgentBackend(): Promise<void> {
  return serialize(async () => {
    const opened = handle; handle = undefined;
    if (opened) await opened.close();
  });
}
