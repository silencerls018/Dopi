import type { RawLanguageModel } from '@tencent-ai/agent-sdk';
import type { WorkBuddyEntry } from './installationDiscovery';
import { buildWorkBuddyEnv, checkWorkBuddyLogin, workBuddyCliEfforts, type WorkBuddyLoginState } from './workerLaunch';
import { buildNativeAccountEnv, nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { accountDisplayLabel } from '../accountDisplayLabel';
import { readProxyPrefs } from '../../proxySettings';

function sdkOptions(entry: WorkBuddyEntry) {
  let proxy;
  try { proxy = readProxyPrefs(); } catch { /* Standalone diagnostic host. */ }
  const clean = buildNativeAccountEnv('workbuddy', buildWorkBuddyEnv('', process.env, proxy));
  // SDK overlays process.env. Explicitly clear removed values so they cannot reappear.
  const env = Object.fromEntries([...new Set([...Object.keys(process.env), ...Object.keys(clean)])]
    .map(key => [key, clean[key] || '']));
  return { environment: 'internal' as const, pathToCodebuddyCode: entry.runtimeScript || entry.hostExe,
    ...(entry.runtimeScript ? { executable: entry.hostExe } : {}), env };
}

export async function loginOfficialCodeBuddy(entry: WorkBuddyEntry, openUrl: (url: string) => Promise<void>): Promise<void> {
  resetAccountInventory();
  const revision = accountRevision, key = inventoryKey(entry);
  const { unstable_v2_authenticate } = await import('@tencent-ai/agent-sdk');
  const result = await unstable_v2_authenticate({ ...sdkOptions(entry), methodId: 'internal', timeout: 300_000,
    onAuthUrl: async ({ authUrl }) => {
      const url = new URL(authUrl);
      if (url.protocol !== 'https:') throw new Error('官方登录返回了无效地址。');
      await openUrl(url.href);
    } });
  if (revision !== accountRevision) return;
  resetAccountInventory();
  if (key !== inventoryKey(entry)) return;
  // Only the SDK's sign-in result carries a display name. Never retain userinfo (it contains credentials).
  const user = result?.userinfo;
  const label = accountDisplayLabel(...[user?.userNickname, user?.userName]
    .filter(value => value !== user?.userId && value !== user?.token));
  if (label) {
    const ttl = 5 * 60_000;
    loginLabel = { key, label, expires: Date.now() + ttl, timer: setTimeout(clearLoginLabel, ttl).unref() };
  }
}

export async function logoutOfficialCodeBuddy(entry: WorkBuddyEntry): Promise<void> {
  resetAccountInventory();
  const { unstable_v2_logout } = await import('@tencent-ai/agent-sdk');
  try { await unstable_v2_logout(sdkOptions(entry)); }
  finally { resetAccountInventory(); }
}

export type OfficialCodeBuddyModelInventory = { models: RawLanguageModel[]; defaultModelId?: string };
let inventory: { key: string; expires: number; operation: Promise<OfficialCodeBuddyModelInventory> } | undefined;
let loginLabel: { key: string; label: string; expires: number; timer: NodeJS.Timeout } | undefined;
let accountRevision = 0;
function clearLoginLabel() {
  clearTimeout(loginLabel?.timer);
  loginLabel = undefined;
}
export function resetAccountInventory() {
  accountRevision++;
  inventory = undefined;
  clearLoginLabel();
}
const inventoryKey = (entry: WorkBuddyEntry) => JSON.stringify([entry, nativeAccountNetworkKey('workbuddy')]);

/** Reading a recent sign-in never starts the CLI or extends the label's lifetime. */
export function workBuddyLoginLabel(entry: WorkBuddyEntry): string | undefined {
  if (loginLabel && (loginLabel.key !== inventoryKey(entry) || loginLabel.expires <= Date.now())) clearLoginLabel();
  return loginLabel?.label;
}

/** Read only the catalog already obtained by the account status probe. The caller's
 * status snapshot owns freshness; this never launches a worker or extends the TTL. */
export function getOfficialCodeBuddyModelInventorySnapshot(entry: WorkBuddyEntry): Promise<OfficialCodeBuddyModelInventory> | undefined {
  return inventory?.key === inventoryKey(entry) ? inventory.operation : undefined;
}
/** Public SDK metadata; no model prompt or media generation is submitted. */
export async function readOfficialCodeBuddyModels(entry: WorkBuddyEntry, force = false): Promise<RawLanguageModel[]> {
  return (await readInventory(entry, force)).models;
}

async function readInventory(entry: WorkBuddyEntry, force: boolean): Promise<OfficialCodeBuddyModelInventory> {
  const key = inventoryKey(entry);
  if (!force && inventory?.key === key && inventory.expires > Date.now()) return inventory.operation;
  const operation = loadModels(entry);
  const pending = { key, expires: Date.now() + 30_000, operation };
  inventory = pending;
  try { return await operation; }
  catch (error) { if (inventory === pending) inventory = undefined; throw error; }
}

/** ACP establishes login; the SDK's public catalog avoids ACP's early startup list. */
export async function checkOfficialCodeBuddyLogin(entry: WorkBuddyEntry | null, timeoutMs = 30_000): Promise<WorkBuddyLoginState> {
  const revision = accountRevision;
  const state = await checkWorkBuddyLogin(entry, timeoutMs);
  // A probe from the previous account must not repopulate the new account's inventory.
  if (revision !== accountRevision) return state;
  if (!entry || !state.loggedIn) { clearLoginLabel(); return state; }
  if (loginLabel && loginLabel.key !== inventoryKey(entry)) clearLoginLabel();
  try {
    const { models: raw, defaultModelId } = await readInventory(entry, true);
    const options = (Array.isArray(raw) ? raw : []).flatMap(model => model && typeof model.id === 'string'
      && /^[\w./:-]{1,160}$/.test(model.id) && !model.disabled && model.id !== 'auto'
      ? [{ id: model.id, name: model.name || model.id,
        reasoningEfforts: workBuddyCliEfforts(model.supportsReasoning === false ? undefined : model.reasoning?.supportedEfforts),
        ...(model.descriptionZh || model.description ? { description: model.descriptionZh || model.description } : {}) }] : []);
    if (!options.length) throw new Error('Empty official model catalog');
    const reasoningEfforts = options.find(model => model.id === defaultModelId)?.reasoningEfforts ?? state.reasoningEfforts ?? [];
    const modelOptions = [{ id: 'auto', name: 'CLI 默认模型' }, ...new Map(options.map(model => [model.id, model])).values()];
    return { ...state, models: modelOptions.map(model => model.id), modelOptions, reasoningEfforts, modelWarning: undefined };
  } catch {
    // Catalog refresh failure does not invalidate an authenticated, usable session.
    return { ...state, modelWarning: '官方 SDK 模型目录暂未刷新，当前显示 CLI 会话提供的列表；登录仍有效，可继续调用或稍后刷新。' };
  }
}
async function loadModels(entry: WorkBuddyEntry): Promise<OfficialCodeBuddyModelInventory> {
  const { unstable_v2_createSession } = await import('@tencent-ai/agent-sdk');
  const session = unstable_v2_createSession({ ...sdkOptions(entry), tools: [], permissionMode: 'dontAsk',
    settingSources: [], strictMcpConfig: true, persistSession: false });
  // SDK 0.3.286 emits --request-timeout-ms, which its bundled CLI 2.171.0 rejects.
  // Bound metadata lifetime here and always close the official session.
  let timer: NodeJS.Timeout | undefined;
  try {
    const models = await Promise.race([session.getAvailableModelsRaw(), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('官方 CLI 模型目录查询超时，请刷新重试。')), 30_000);
    })]);
    // This getter is populated only after the public catalog request initializes
    // the CLI. Missing default metadata must not break the existing catalog/login.
    let defaultModelId: string | undefined;
    try {
      const value = session.getModel();
      if (typeof value === 'string' && value !== 'auto' && /^[\w./:-]{1,160}$/.test(value)) defaultModelId = value;
    } catch { /* Older SDKs may expose only the public catalog. */ }
    return { models, ...(defaultModelId ? { defaultModelId } : {}) };
  } finally { clearTimeout(timer); session.close(); }
}
