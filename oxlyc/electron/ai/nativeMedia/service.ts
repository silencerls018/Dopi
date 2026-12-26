import { ipcMain } from 'electron';
import { isDeepStrictEqual } from 'node:util';
import { readCatalog, mutateCatalog } from '../../catalog/catalogStore';
import { nativeMediaMappings, nativeMediaName, defaultMediaModes, NATIVE_MEDIA_PROVIDERS } from '../../catalog/nativeMediaCatalog';
import { nativeMediaVendorKey, type NativeMediaKind, type NativeMediaProvider, type NativeMediaStatus, type NativeMediaModel } from './contract';
import { mediaEntry, mediaLogin, nativeVersion, nativeMediaModels, versionSupportsMedia } from './inventory';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { nativeAccountGuard } from '../nativeAccountGuard';
import { doubaoProjectChat } from '../doubaoAgent/projectChat';

// Pin queued work to the account that supplied its menu. Keep the fingerprint
// private to the main process, outside the catalog and the IPC response.
const verifiedAccounts = new WeakMap<NativeMediaStatus, string>();
export function doubaoMediaAccount(status: NativeMediaStatus): string {
  const account = verifiedAccounts.get(status);
  if (!account) throw new Error('请重新验证豆包桌面端连接。');
  return account;
}

const pending = new WeakMap<() => void, { network: string; force: boolean; operation: Promise<NativeMediaStatus> }>();
const cache = new WeakMap<() => void, { network: string; at: number; value: NativeMediaStatus }>();
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
export function reconcileNativeModels(provider: NativeMediaProvider, kind: NativeMediaKind, models: NativeMediaModel[], available: boolean) {
  const vendorKey = nativeMediaVendorKey(provider, kind);
  const previous = readCatalog();
  const vendor = previous.vendors.find(v => v.key === vendorKey);
  const native = object(object(vendor?.meta).nativeMedia);
  const definitions = nativeMediaMappings(provider, kind);
  // Compare the normalized menu, including controls and limits. No timestamp
  // changes or disk writes on a background probe with an unchanged menu.
  if (provider === 'doubao' && native.available === available &&
      definitions.every(def => previous.mappings.some(row => row.vendorKey === vendorKey &&
        row.id === def.id && row.enabled && row.taskKind === def.taskKind && isDeepStrictEqual(row.statusMapping, def.statusMapping) &&
        isDeepStrictEqual(row.create, def.create) && isDeepStrictEqual(row.query, def.query)))) {
    const active = previous.models.filter(row => row.vendorKey === vendorKey &&
      (row.enabled || object(object(row.meta).nativeMedia).available !== false));
    if (active.length === models.length && models.every(model => active.some(row =>
      row.kind === kind && row.modelKey === vendorKey + '/' + model.id && row.labelZh === nativeMediaName(provider) + ' · ' + model.name &&
      isDeepStrictEqual(object(row.meta).nativeMedia, { ...model, provider, kind, model: model.id, available: true })))) return false;
  }
  mutateCatalog(tx => {
    tx.upsertVendor({ key: vendorKey, name: `${nativeMediaName(provider)} ${kind === 'image' ? '图片' : '视频'}（账号）`,
      enabled: vendor?.enabled ?? false, authType: 'none', baseUrlHint: `local://${provider}/${kind}`,
      meta: { ...object(vendor?.meta), nativeMedia: { provider, kind, available } } });
    if (provider === 'codex') {
      // Enrich the existing login model without replacing its mapping or user enablement.
      const model = models[0];
      if (model) for (const old of previous.models.filter(m => m.vendorKey === vendorKey)) tx.upsertModel({ ...old,
        meta: { ...object(old.meta), nativeMedia: { ...model, provider, kind, model: model.id, available } } });
      return;
    }
    for (const definition of definitions) tx.upsertMapping({ ...definition, vendorKey, enabled: true });
    const ids = new Set(models.map(m => `${vendorKey}/${m.id}`));
    for (const old of previous.models.filter(m => m.vendorKey === vendorKey && !ids.has(m.modelKey))) {
      const meta = object(old.meta), native = object(meta.nativeMedia);
      tx.upsertModel({ ...old, enabled: false, meta: { ...meta, nativeMedia: { ...native, available: false,
        userEnabled: native.available === false ? native.userEnabled : old.enabled } } });
    }
    for (const model of models) {
      const modelKey = `${vendorKey}/${model.id}`;
      const old = previous.models.find(m => m.vendorKey === vendorKey && m.modelKey === modelKey);
      const meta = object(old?.meta), native = object(meta.nativeMedia);
      tx.upsertModel({ vendorKey, modelKey, labelZh: `${nativeMediaName(provider)} · ${model.name}`, kind,
        enabled: native.available === false ? native.userEnabled !== false : old?.enabled ?? true,
        meta: { ...meta, nativeMedia: { ...model, provider, kind, model: model.id, available: true } } });
    }
  });
  return true;
}
export async function getNativeMediaStatus(provider: NativeMediaProvider, force = false): Promise<NativeMediaStatus> {
  if (!NATIVE_MEDIA_PROVIDERS.includes(provider)) throw new Error('未知账号平台');
  // Doubao owns its connection and may switch accounts while the app is open.
  // Share an in-flight probe, but never reuse an earlier session for a new request.
  const network = provider === 'doubao' ? 'desktop' : nativeAccountNetworkKey(provider);
  const assertCurrent = nativeAccountGuard(provider === 'antigravity' ? 'gemini' : provider);
  const cached = provider === 'doubao' ? undefined : cache.get(assertCurrent);
  if (!force && cached?.network === network && Date.now() - cached.at < 30000) return withEnabled(cached.value);
  const waiting = pending.get(assertCurrent);
  if (waiting?.network === network && (provider !== 'doubao' || !force || waiting.force)) return waiting.operation;
  const operation = (async () => {
    // An explicit refresh must observe the current desktop account. Queue
    // exactly one fresh read behind any older probe so its writes finish first.
    if (provider === 'doubao' && waiting) await waiting.operation.catch(() => undefined);
    const login = await mediaLogin(provider, force);
    assertCurrent();
    const entry = await mediaEntry(provider);
    assertCurrent();
    const version = provider === 'doubao' ? login.desktopVersion || '' : entry ? await nativeVersion(entry, provider) : '';
    let catalogChanged = false;
    const capabilities = await Promise.all((['image', 'video'] as const).map(async kind => {
      const supported = defaultMediaModes(provider, kind).length > 0;
      const compatible = versionSupportsMedia(provider, kind, version);
      let discoveryError = '';
      const requiresLogin = provider === 'workbuddy' || provider === 'doubao';
      const models = requiresLogin && !login.loggedIn ? [] : await nativeMediaModels(provider, kind, entry, login.doubaoOptions)
        .catch(() => { discoveryError = '官方模型目录读取失败，请刷新检测后重试。'; return []; });
      assertCurrent();
      const accountModels = !requiresLogin || models.length > 0;
      const available = supported && compatible && login.loggedIn && accountModels;
      const reason = !supported ? '尚未确认该平台提供可接入的原生视频工具'
        : !login.installed ? '请先安装客户端' : !login.loggedIn ? login.message || '请先完成账号登录'
          : !compatible ? '当前客户端版本未通过媒体能力检测，请更新后刷新'
            : !accountModels ? discoveryError || (provider === 'doubao'
              ? `当前豆包账号或客户端版本没有可用的${kind === 'image' ? '图片' : '视频'}生成选项。` : '官方 CLI 媒体入口尚未就绪，请刷新检测。')
              : provider === 'workbuddy' ? '使用官方 CLI 默认媒体模型；公开接口未提供具体型号列表，当前账号的实际生成结果尚未验证。' : '';
      if (supported && (provider !== 'doubao' || (!login.menuUnavailable && !discoveryError)) &&
          reconcileNativeModels(provider, kind, models, available))
        catalogChanged = true;
      const menu = provider === 'doubao' && login.loggedIn ? login.doubaoOptions?.[kind] : undefined;
      const lockedModels = Array.isArray(menu) ? [...new Set(menu.filter(item => item?.locked && item.name?.trim())
        .map(item => item.name))] : [];
      return { kind, vendorKey: nativeMediaVendorKey(provider, kind), supported, available, enabled: false, reason, models,
        ...(lockedModels.length ? { lockedModels } : {}) };
    }));
    assertCurrent();
    const value = withEnabled({ provider, version, capabilities,
      ...(provider === 'doubao' ? { catalogChanged, menuUnavailable: !!login.menuUnavailable } : {}) });
    if (provider === 'doubao' && login.doubaoAccount) verifiedAccounts.set(value, login.doubaoAccount);
    if (provider !== 'doubao') cache.set(assertCurrent, { network, at: Date.now(), value });
    return value;
  })();
  pending.set(assertCurrent, { network, force, operation });
  try { return await operation; } finally { if (pending.get(assertCurrent)?.operation === operation) pending.delete(assertCurrent); }
}
function withEnabled(status: NativeMediaStatus): NativeMediaStatus {
  const vendors = readCatalog().vendors;
  return { ...status, capabilities: status.capabilities.map(cap => ({ ...cap, enabled: vendors.some(v => v.key === cap.vendorKey && v.enabled) })) };
}
export async function setNativeMediaEnabled(provider: NativeMediaProvider, kind: NativeMediaKind, enabled: boolean) {
  if (!['image', 'video'].includes(kind) || typeof enabled !== 'boolean') throw new Error('媒体开关参数无效');
  if (provider === 'doubao' && !enabled) {
    const key = nativeMediaVendorKey(provider, kind);
    if (readCatalog().vendors.some(v => v.key === key && v.enabled)) mutateCatalog(tx => tx.upsertVendor({ key, enabled }));
    // A local preference write cannot attest to the desktop account or its menu.
    return withEnabled({ provider, version: '', capabilities: (['image', 'video'] as const).map(type => ({
      kind: type, vendorKey: nativeMediaVendorKey(provider, type), supported: true, available: false,
      enabled: false, reason: '', models: [],
    })) });
  }
  const status = await getNativeMediaStatus(provider, provider === 'doubao');
  const capability = status.capabilities.find(c => c.kind === kind)!;
  if (enabled && !capability.available) throw new Error(capability.reason);
  if (capability.supported) mutateCatalog(tx => tx.upsertVendor({ key: capability.vendorKey, enabled }));
  return withEnabled(status);
}
export function registerNativeMediaIpc(onCatalogRefreshed: () => void) {
  // Confirmation spends a one-shot grant. Keep it out of the read-only task query path.
  ipcMain.handle('oxlyc:native-media:review-doubao-video', async (_event, target) =>
    (await import('./jobs')).reviewDoubaoVideo(target));
  ipcMain.handle('oxlyc:native-media:confirm-doubao-video', async (_event, target) =>
    (await import('./jobs')).confirmDoubaoVideo(target));
  ipcMain.handle('oxlyc:native-media:doubao-project-chat', (_event, enabled?: boolean) => doubaoProjectChat(enabled));
  ipcMain.handle('oxlyc:native-media:status', (_event, provider: NativeMediaProvider, force?: boolean) => getNativeMediaStatus(provider, force));
  ipcMain.handle('oxlyc:native-media:enable', (_event, provider: NativeMediaProvider, kind: NativeMediaKind, enabled: boolean) => setNativeMediaEnabled(provider, kind, enabled));
  const { vendors, mappings } = readCatalog();
  // A saved video node can run before the first asynchronous account probe
  // completes on upgrade. Install only the missing native route. No feature
  // is enabled here, and the job still checks the current account and model.
  const videoKey = nativeMediaVendorKey('doubao', 'video');
  if (vendors.some(row => row.key === videoKey && row.enabled) &&
      !mappings.some(row => row.vendorKey === videoKey && row.taskKind === 'image_to_video')) {
    const route = nativeMediaMappings('doubao', 'video').find(row => row.taskKind === 'image_to_video');
    if (route) mutateCatalog(tx => tx.upsertMapping({ ...route, vendorKey: videoKey, enabled: true }));
  }
  for (const provider of NATIVE_MEDIA_PROVIDERS) if ((['image', 'video'] as const).some(kind => vendors.some(v => v.key === nativeMediaVendorKey(provider, kind) && v.enabled))) {
    // A slow desktop probe can finish after the canvas cached the previous session.
    // Refresh each account as it settles without waiting for unrelated clients.
    void getNativeMediaStatus(provider).then(onCatalogRefreshed).catch(() => undefined);
  }
}
