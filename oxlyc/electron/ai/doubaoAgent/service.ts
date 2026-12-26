import { isNativeTextBridgeEnabled } from '../../settings/nativeTextCompatibility';
import { nativeTextCompatibilityMessage } from '../../shared/legacyNativeTextBridge';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { mutateCatalog, prepareCatalogApiKey, readCatalog } from '../../catalog/catalogStore';
import { DOUBAO_AGENT_FIXED_PORT, DOUBAO_AGENT_VENDOR_KEY, DOUBAO_AGENT_VENDOR_SEED } from '../../catalog/doubaoAgentVendor';
import { startQoderAgentServer, newQoderAgentToken, isQoderAgentToken, type QoderAgentServerHandle, type QoderAgentServerOptions } from '../qoderAgent/chatServer';
import { nativeDecisionPrompt } from '../nativeDecisionSessions';
import { readClientPath } from '../clientDiscovery/clientPaths';
import { doubaoPrompt, parseDoubaoDecision, validateDoubaoMessages } from './toolProtocol';
import { doubaoHttpError } from './errors';
import { ensureDoubaoConnection } from './connection';
import { discoverDoubaoLocation, probeDoubao, runDoubao, type DoubaoInventory, type DoubaoLocation } from './runtime';

export type DoubaoAgentStatus = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error'; message: string;
  enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string;
  models: string[]; modelOptions: Array<{ id: string; name: string; isDefault?: boolean; description?: string }>; version?: string; reasoningEffort?: string;
};
type Settings = { enabled: boolean; token: string; model: string };
export type DoubaoOptions = QoderAgentServerOptions & {
  location?: () => DoubaoLocation | null | Promise<DoubaoLocation | null>; probe?: typeof probeDoubao; run?: typeof runDoubao;
};
const settingsPath = () => path.join(getSettingsRoot(), 'doubao-agent.json');
let handle: QoderAgentServerHandle | undefined;
let cache: { key: string; at: number; inventory: DoubaoInventory } | undefined;
let pending: { key: string; result: Promise<DoubaoInventory> } | undefined;
let mutation: Promise<unknown> = Promise.resolve();
export function normalizeDoubaoSettings(raw: unknown): Settings {
  const value = raw && typeof raw === 'object' ? raw as Partial<Settings> : {};
  return { enabled: value.enabled === true, token: isQoderAgentToken(value.token) ? value.token as string : '', model: typeof value.model === 'string' ? value.model.trim() : '' };
}
export function readDoubaoSettings(): Settings {
  try { return normalizeDoubaoSettings(readJsonFile(settingsPath())); } catch { return normalizeDoubaoSettings(null); }
}
function write(settings: Settings) { writeJsonFileAtomic(settingsPath(), settings); }
function serialize<T>(work: () => Promise<T>): Promise<T> { const next = mutation.then(work, work); mutation = next.catch(() => undefined); return next; }
const locationKey = (entry: DoubaoLocation) => JSON.stringify([entry.executablePath, entry.dataDir]);
async function location(options: DoubaoOptions, force = false) {
  const entry = await (options.location ? options.location() : discoverDoubaoLocation(force));
  const key = entry && locationKey(entry);
  if (pending?.key !== key) pending = undefined;
  if (cache?.key !== key) cache = undefined;
  return entry;
}
const cachedFor = (entry: DoubaoLocation | null) => entry && cache?.key === locationKey(entry) ? cache.inventory : undefined;
async function inventory(options: DoubaoOptions, force = false, resolved?: DoubaoLocation) {
  const entry = resolved ?? await location(options, force);
  if (!entry) throw new Error('未检测到 Windows 豆包客户端。');
  const key = locationKey(entry);
  if (pending?.key === key) return pending.result;
  if (!force && cache?.key === key && Date.now() - cache.at < 30000) return cache.inventory;
  const result = (options.probe || probeDoubao)(entry);
  pending = { key, result };
  try {
    const value = await result;
    if (pending?.result === result) cache = { key, at: Date.now(), inventory: value };
    return value;
  } catch (error) { if (pending?.result === result && cache?.key === key) cache = undefined; throw error; }
  finally { if (pending?.result === result) pending = undefined; }
}
export async function getDoubaoAgentStatus(options: DoubaoOptions = {}, force = false, snapshot = false): Promise<DoubaoAgentStatus> {
  const entry = await location(options, force), settings = readDoubaoSettings();
  let found: DoubaoInventory | undefined, message = '';
  try { found = entry ? snapshot ? cachedFor(entry) : await inventory(options, force, entry) : undefined; }
  catch (error) { message = error instanceof Error ? error.message : String(error); }
  return { installed: !!entry, loggedIn: !!found, enabled: isNativeTextBridgeEnabled() && settings.enabled, running: isNativeTextBridgeEnabled() && !!handle,
    checkState: !entry ? 'unavailable' : found ? 'ready' : /请先.*登录/.test(message) ? 'needs-login' : 'error', message,
    baseUrl: isNativeTextBridgeEnabled() ? handle?.baseUrl || '' : '', executablePath: readClientPath('doubao'), resolvedPath: entry?.executablePath || '',
    model: settings.model || found?.models.find(row => row.isDefault)?.id || found?.models[0]?.id || '',
    models: found?.models.map(row => row.id) || [], modelOptions: found?.models.map(({ id, name, isDefault }) => ({ id, name, isDefault })) || [], version: found?.version };
}
async function applyCatalog(enabled: boolean, found?: DoubaoInventory, opened?: QoderAgentServerHandle) {
  const preparedKey = opened ? await prepareCatalogApiKey(DOUBAO_AGENT_VENDOR_KEY, { apiKey: opened.token, enabled: true }) : null;
  if (enabled && !isNativeTextBridgeEnabled()) throw new Error(nativeTextCompatibilityMessage());
  const previous = readCatalog().models.filter(row => row.vendorKey === DOUBAO_AGENT_VENDOR_KEY);
  mutateCatalog(tx => {
    tx.upsertVendor({ key: DOUBAO_AGENT_VENDOR_KEY, name: DOUBAO_AGENT_VENDOR_SEED.name, enabled, authType: 'bearer', authHeader: null,
      providerKind: 'openai-compatible', baseUrlHint: opened?.baseUrl || DOUBAO_AGENT_VENDOR_SEED.baseUrl });
    if (preparedKey) tx.upsertApiKey(preparedKey);
    tx.upsertModel({ vendorKey: DOUBAO_AGENT_VENDOR_KEY, modelKey: DOUBAO_AGENT_VENDOR_KEY, labelZh: '豆包文本（账号默认）', kind: 'text', enabled, meta: { requiresExplicitSelection: true } });
    for (const row of previous.filter(row => row.modelKey !== DOUBAO_AGENT_VENDOR_KEY)) {
      tx.upsertModel({ ...row, enabled: enabled && !!found?.models.some(model => `doubao-model-${model.nativeId}` === row.modelKey) });
    }
    for (const model of found?.models || []) tx.upsertModel({ vendorKey: DOUBAO_AGENT_VENDOR_KEY,
      modelKey: `doubao-model-${model.nativeId}`, modelAlias: model.id, labelZh: `豆包 · ${model.name}`, kind: 'text', enabled,
      meta: { requiresExplicitSelection: true, capabilities: { reasoning: false } } });
  });
}
async function start(options: DoubaoOptions = {}) {
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  if (handle) return { ok: true as const };
  const initial = await location(options);
  if (!initial) throw new Error('未检测到 Windows 豆包客户端。');
  const found = await inventory(options, false, initial);
  const settings = readDoubaoSettings();
  const model = settings.model || found.models.find(row => row.isDefault)?.id || found.models[0]?.id;
  if (!found.models.some(row => row.id === model)) throw new Error('豆包原先选定的模型已不可用，请刷新后重新选择。');
  if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
  const opened = await startQoderAgentServer({ ...options, isAvailable: isNativeTextBridgeEnabled, port: options.port ?? DOUBAO_AGENT_FIXED_PORT,
    token: settings.token || newQoderAgentToken(), backendName: '豆包', modelKey: DOUBAO_AGENT_VENDOR_KEY,
    allowHermesPlaceholder: false, requestModelFromBody: true, deferStreamHeaders: true, formatError: doubaoHttpError,
    getModels: async () => cachedFor(await location(options))?.models.map(row => row.id) || [], getModel: () => readDoubaoSettings().model,
    // The shared HTTP transport needs synchronous metadata. Only runAgent
    // uses the actual desktop, resolved afresh together with its account.
    resolveEntry: () => ({ hostExe: initial.executablePath, installDir: path.dirname(initial.executablePath) }),
    runAgent: async (_entry, prompt, system, onText, signal, timeoutMs, selection, requested, messages = []) => {
      // Hermes can add a transport-level reasoning default even when the user
      // chose "default". Doubao owns reasoning through the selected model;
      // this adapter has no independent effort control to forward or reject.
      const entry = await location(options);
      if (!entry) throw new Error('豆包安装路径失效。');
      const expectedAccount = cachedFor(entry)?.account;
      if (!expectedAccount) throw new Error('豆包账号状态未就绪，请刷新检测。');
      const current = await inventory(options, false, entry);
      if (current.account !== expectedAccount) {
        if (cache?.inventory === current) cache = undefined;
        throw new Error('豆包登录账号已变化，请刷新检测后重试；未复用原会话。');
      }
      const model = requested || readDoubaoSettings().model;
      validateDoubaoMessages(messages);
      const input = doubaoPrompt(system, nativeDecisionPrompt(messages, prompt), selection);
      const started = Date.now(), requestId = randomUUID().slice(0,8);
      const prefix = `[oxlyc:account] 豆包请求 ${requestId}`;
      let accepted = false;
      console.info(`${prefix} 本机已接收`, {model, promptChars:input.length, tools:selection.tools.length});
      try {
        const result = await (options.run || runDoubao)(entry, current, model, input, signal, timeoutMs, receipt => {
          if (!accepted && receipt.conversationId && receipt.runId) {
            accepted = true;
            console.info(`${prefix} 豆包已受理，等待回复`, receipt);
          }
        });
        const decision = parseDoubaoDecision(result.text, selection);
        console.info(`${prefix} 已返回`, {elapsedMs:Date.now()-started, tools:decision.calls.length});
        if (decision.content) onText(decision.content);
        return decision.calls;
      } catch (error) {
        console.warn(`${prefix} 未完成`, {accepted, elapsedMs:Date.now()-started, ...doubaoHttpError(error instanceof Error ? error : new Error(String(error)))});
        throw error;
      }
    },
  });
  if (!isNativeTextBridgeEnabled()) { if (opened.ok) await opened.handle.close(); return { ok: false as const, error: nativeTextCompatibilityMessage() }; }
  if (!opened.ok) return opened;
  try { await applyCatalog(true, found, opened.handle); write({ ...settings, token: opened.handle.token, model, enabled: true }); handle = opened.handle; }
  catch (error) { await opened.handle.close(); throw error; }
  // Account registration never writes a profile, global selection, or chat database.
  return { ok: true as const };
}
export function setDoubaoAgentEnabled(enabled: boolean, options: DoubaoOptions = {}) {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled()) return { ok: false as const, error: nativeTextCompatibilityMessage() };
    try {
      if (!enabled) {
        const opened = handle; handle = undefined;
        write({ ...readDoubaoSettings(), enabled: false }); await applyCatalog(false); await opened?.close();
      } else {
        const result = await start(options);
        if (!result.ok) return { ...result, status: await getDoubaoAgentStatus(options, false, true) };
      }
      return { ok: true, status: await getDoubaoAgentStatus(options, false, true) };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error), status: await getDoubaoAgentStatus(options, false, true) }; }
  });
}
export function refreshDoubaoAgentModels(force = false, options: DoubaoOptions = {}) {
  return serialize(async () => {
    try {
      const found = await inventory(options, force);
      // Native canvas also refreshes this inventory. Only an already-running
      // compatibility transport may update its catalog; refresh never starts it.
      if (isNativeTextBridgeEnabled() && handle) await applyCatalog(true, found, handle);
      return { ok: true, status: await getDoubaoAgentStatus(options, false, true) };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error), status: await getDoubaoAgentStatus(options, false, true) }; }
  });
}
export function configureDoubaoAgent(input: { model?: string; reasoningEffort?: string }, options: DoubaoOptions = {}) {
  return serialize(async () => {
    if (input.reasoningEffort !== undefined) return { ok: false, error: '豆包接入的推理能力由模型决定。' };
    const found = await inventory(options);
    if (!input.model || !found.models.some(row => row.id === input.model)) return { ok: false, error: '豆包未提供这个模型，请刷新。' };
    write({ ...readDoubaoSettings(), model: input.model });
    return { ok: true, status: await getDoubaoAgentStatus(options, false, true) };
  });
}
export async function openDoubaoConnection() {
  const entry = await discoverDoubaoLocation(true);
  if (!entry) return { ok: false, error: '未检测到 Windows 豆包客户端。' };
  try {
    await ensureDoubaoConnection(entry);
    cache = undefined;
    pending = undefined;
    return { ok: true };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
}
export async function startDoubaoAgentBackendAtBoot() {
  return serialize(async () => {
    if (!isNativeTextBridgeEnabled() || !readDoubaoSettings().enabled) return;
    try { const result = await start(); if (!result.ok) { if (isNativeTextBridgeEnabled()) await applyCatalog(false); return result.error; } }
    catch (error) { if (isNativeTextBridgeEnabled()) await applyCatalog(false); return error instanceof Error ? error.message : String(error); }
  });
}
export function stopDoubaoAgentBackendOnQuit() { const opened = handle; handle = undefined; if (opened) void opened.close().catch(() => undefined); }

/** Stop compatibility transport without changing the user's per-account preference. */
export function suspendDoubaoAgentBackend(): Promise<void> {
  return serialize(async () => {
    const opened = handle; handle = undefined;
    if (opened) await opened.close();
  });
}
