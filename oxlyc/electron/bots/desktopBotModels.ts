import { hermesProfileHome } from '../ai/hermes/hermesHome';
import { profileNameForRole } from '../ai/hermes/roleProfileSync';
import { readCatalog } from '../catalog/catalogStore';
import { resolveCatalogTextApi, type RoleApiRuntime } from '../catalog/generalApiRuntime';
import { selectExecutableModel } from '../catalog/types';
import { listProjectRoleProfiles, saveRoleCatalogSelection } from '../roles/roleProfileStore';
import { catalogModelCapabilities, gatewayModelCapabilities, nativeBotModelCapabilities, isNativeBotVendor, isBotEffortSupported, type BotModelCapabilities, type NativeBotModelCapabilities } from './desktopBotModelCapabilities';
import { modelDocument, atomicModelWrite as atomicWrite, readBotSelection, writeBotSelection, catalogProviderName, stageBotProvider, persistBotModel, assertActiveBotModel, legacyBotModelVendor } from './botModelConfig';
import { reconcileBotGatewayProviders } from './botGatewayProviders';
import { assertTextVendorCompatibility, isLegacyNativeTextVendor, nativeTextCompatibilityMessage } from '../shared/legacyNativeTextBridge';
import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility';
export { catalogProviderName } from './botModelConfig';

type Rpc = (profile: string, method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
type Homes = (profile: string) => string;
type Options = { providers?: Provider[]; model?: string; provider?: string; [key: string]: unknown };
type Provider = { slug: string; name: string; models: string[]; aliases?: string[]; capabilities?: Record<string, BotModelCapabilities>; [key: string]: unknown };
const CATALOG_PREFIX = 'oxlyc-catalog:';
const effortPattern = /^[a-z][a-z0-9_-]{0,31}$/;
export const catalogProviderSlug = (vendor: string) => `${CATALOG_PREFIX}${vendor}`;
const document = (profile: string, homes: Homes = hermesProfileHome) => modelDocument(homes(profile));
function configuredEffort(profile: string, homes: Homes): string {
  const raw = document(profile, homes).doc.getIn(['agent', 'reasoning_effort']);
  if (raw && typeof raw === 'object' && 'toJSON' in raw && typeof raw.toJSON === 'function') {
    const value = raw.toJSON() as { enabled?: boolean; effort?: string };
    return value.enabled === false ? 'none' : value.effort || '';
  }
  return raw === false ? 'none' : typeof raw === 'string' ? raw : '';
}
async function resolveSelection(vendorKey: string, modelKey: string) {
  assertTextVendorCompatibility(vendorKey, isNativeTextBridgeEnabled());
  const catalog = readCatalog();
  const selected = selectExecutableModel(catalog.models, vendorKey, modelKey, 'text');
  const runtime = selected && resolveCatalogTextApi(catalog, { vendorKey, modelKey: selected.modelKey });
  if (!selected || !runtime) throw new Error('该模型不可用，请检查账号、API Key 或端点配置');
  if (isNativeBotVendor(vendorKey) && !(await nativeBotModelCapabilities(vendorKey))?.available) {
    throw new Error('该本机账号尚未就绪，请在模型设置中开启接入并刷新登录检测');
  }
  return { selected, runtime };
}

/** Add an isolated endpoint/credential reference without changing the BOT's
 * default, generic API key, or another running session's provider entry. */
export function stageBotCatalogProvider(profile: string, vendorKey: string, runtime: RoleApiRuntime, homes: Homes = hermesProfileHome) {
  return stageBotProvider(homes(profile), vendorKey, runtime);
}

export async function botModelOptions(profile: string, params: Record<string, unknown>, rpc: Rpc, homes: Homes = hermesProfileHome): Promise<Options & { providers: Provider[]; currentEffort: string; currentCatalogProvider?: string }> {
  const compatibility = isNativeTextBridgeEnabled();
  const recoveryError = compatibility ? await import('../ai/workbuddyAgent/service').then(({ restoreWorkBuddyAgentBackend }) =>
    restoreWorkBuddyAgentBackend(params.refresh === true)).catch(() => 'WorkBuddy 接入恢复失败，请在模型设置中刷新检测') : undefined;
  const gateway = await rpc(profile, 'model.options', { profile, explicit_only: true, ...(params.session_id ? { session_id: params.session_id } : {}), ...(params.refresh ? { refresh: true } : {}) }, params.refresh ? 60_000 : 30_000) as Options;
  if (!gateway || !Array.isArray(gateway.providers)) throw new Error('当前 Hermes 未返回兼容的模型目录；请检查 Hermes 更新或重试');
  const catalog = readCatalog();
  const native = new Map<string, Promise<NativeBotModelCapabilities | null>>();
  const catalogProviders = new Map<string, Provider>();
  const candidatesFromCatalog = catalog.models.flatMap(model => {
    if (model.kind !== 'text' || (!compatibility && isLegacyNativeTextVendor(model.vendorKey))) return [];
    const runtime = resolveCatalogTextApi(catalog, { vendorKey: model.vendorKey, modelKey: model.modelKey });
    return runtime ? [{ model, runtime }] : [];
  });
  for (const { model } of candidatesFromCatalog) if (!native.has(model.vendorKey)) native.set(model.vendorKey, nativeBotModelCapabilities(model.vendorKey).catch(() => isNativeBotVendor(model.vendorKey) ? { available: false } : null));
  await Promise.all([...native.values()]);
  const available = [] as typeof candidatesFromCatalog;
  for (const item of candidatesFromCatalog) {
    if (!isNativeBotVendor(item.model.vendorKey) || (await native.get(item.model.vendorKey))?.available) available.push(item);
  }
  const { doc } = document(profile, homes);
  gateway.providers = reconcileBotGatewayProviders(gateway.providers, doc, new Set(available.map(item => item.model.vendorKey)));
  // The session snapshot is authoritative while a running turn keeps its old
  // selection. The settings backend's directory follows the profile default.
  const currentModel = String(params.model || gateway.model || '');
  const currentProvider = String(params.provider || gateway.provider || '');
  const saved = readBotSelection(homes(profile));
  const currentEndpoint = currentProvider.startsWith('custom:')
    ? doc.getIn(['providers', currentProvider.slice(7), 'base_url']) : doc.getIn(['model', 'base_url']);
  const candidates = available.filter(({ runtime }) => runtime.model === currentModel && runtime.baseUrl === currentEndpoint);
  const exactOwner = catalog.vendors.some(vendor => [catalogProviderName(vendor.key), `custom:${catalogProviderName(vendor.key)}`].includes(currentProvider));
  const legacyOwner = exactOwner ? undefined : candidates.length === 1 ? candidates[0].model.vendorKey : saved.model === currentModel && saved.provider === currentProvider ? saved.vendorKey : undefined;
  let currentCatalogProvider: string | undefined;
  for (const { model, runtime } of available) {
    const slug = catalogProviderSlug(model.vendorKey);
    const exactProvider = `custom:${catalogProviderName(model.vendorKey)}`;
    const bareProvider = catalogProviderName(model.vendorKey);
    const vendor = catalog.vendors.find(value => value.key === model.vendorKey);
    const upstream = gateway.providers.find(row => row.slug === exactProvider || row.slug === bareProvider || row.aliases?.includes(exactProvider));
    const vendorName = String(vendor?.name || model.vendorKey);
    const entry = catalogProviders.get(slug) ?? { ...upstream, slug, name: isNativeBotVendor(model.vendorKey) || /API/i.test(vendorName) ? vendorName : `${vendorName}（API）`, models: [], aliases: [...new Set([exactProvider, bareProvider, ...(upstream?.aliases || [])])], capabilities: {} };
    if (!entry.models.includes(runtime.model)) entry.models.push(runtime.model);
    const own = await native.get(model.vendorKey);
    const { available: _available, ...nativeCapabilities } = own || {} as Partial<NativeBotModelCapabilities>;
    entry.capabilities![runtime.model] = { ...upstream?.capabilities?.[runtime.model], ...catalogModelCapabilities(model.meta), ...nativeCapabilities, ...gatewayModelCapabilities(gateway, model.vendorKey, vendorName, runtime.model, exactProvider) };
    if (entry.aliases!.includes(currentProvider) || legacyOwner === model.vendorKey) {
      if (!entry.aliases!.includes(currentProvider)) entry.aliases!.push(currentProvider);
      if (currentModel === runtime.model) currentCatalogProvider = slug;
    }
    catalogProviders.set(slug, entry);
  }
  const ownedAliases = new Set([...catalogProviders.values()].flatMap(provider => provider.aliases || []));
  const extraOwned = new Map<string, Provider>();
  const officialProviders = gateway.providers.flatMap(provider => {
    if (!ownedAliases.has(provider.slug)) return [provider];
    const owned = [...catalogProviders.values()].find(row => row.aliases?.includes(provider.slug));
    const remaining = provider.models.filter(model => !owned?.models.includes(model));
    if (remaining.length && owned) {
      const previous = extraOwned.get(owned.slug);
      extraOwned.set(owned.slug, { ...provider, ...previous, name: owned.name,
        models: [...new Set([...(previous?.models || []), ...remaining])], aliases: owned.aliases,
        capabilities: { ...provider.capabilities, ...previous?.capabilities } });
    }
    return [];
  });
  const providers = [...catalogProviders.values(), ...officialProviders, ...extraOwned.values()];
  const blocked = !compatibility && legacyBotModelVendor({ model: currentModel, provider: currentProvider }, doc);
  const warnings = [blocked ? nativeTextCompatibilityMessage(blocked) : '', recoveryError || ''].filter(Boolean);
  return { ...gateway, providers, model: currentModel, provider: currentProvider, currentEffort: configuredEffort(profile, homes), ...(currentCatalogProvider ? { currentCatalogProvider } : {}), ...(warnings.length ? { nativeAccountWarnings: warnings } : {}) };
}

/** Preparation never changes the model default. The official gateway decides
 * confirmation/deferred application; only an explicit save persists default. */
export async function handleBotModelRequest(profile: string, payload: Record<string, unknown>, rpc: Rpc, homes: Homes = hermesProfileHome) {
  if (payload.kind === 'catalog-models') {
    // Hermes 1.0.3 asks for usage separately when the picker opens. The
    // profile-scoped reply contains gauges only, not a model catalog to merge.
    if (payload.picker_usage === true) {
      return rpc(profile, 'model.options', { profile, explicit_only: true, picker_usage: true }, 30_000);
    }
    return botModelOptions(profile, payload, rpc, homes);
  }
  const vendorKey = String(payload.vendorKey || '');
  const modelKey = String(payload.modelKey || '');
  assertTextVendorCompatibility(vendorKey, isNativeTextBridgeEnabled());
  if (!vendorKey) assertActiveBotModel({ provider: payload.provider, model: payload.model || modelKey }, document(profile, homes).doc);
  if (payload.kind === 'prepare-catalog-model') {
    const { runtime } = await resolveSelection(vendorKey, modelKey);
    return stageBotCatalogProvider(profile, vendorKey, runtime, homes);
  }
  if (payload.kind === 'save-bot-model-default') {
    if (!vendorKey) {
      const provider = String(payload.provider || '');
      const options = await botModelOptions(profile, payload, rpc, homes);
      const owner = options.providers.find(row => row.models.includes(modelKey) && (row.slug === provider || row.aliases?.includes(provider)));
      if (!owner || owner.slug.startsWith(CATALOG_PREFIX) || !owner.models.includes(modelKey)) throw new Error('当前 Hermes 模型来源不可用，请刷新后重试');
      const result = await rpc(profile, 'config.set', { session_id: payload.session_id, key: 'model', value: `${modelKey} --provider ${provider} --global`, ...(payload.confirm_expensive_model === true ? { confirm_expensive_model: true } : {}) }) as { confirm_required?: boolean; deferred?: boolean };
      if (!result?.confirm_required) writeBotSelection(homes(profile), { version: 2, source: 'hermes', model: modelKey, provider });
      return result;
    }
    const { selected, runtime } = await resolveSelection(vendorKey, modelKey);
    const projectId = String(payload.projectId || '');
    const role = projectId ? listProjectRoleProfiles(projectId).find(value => profileNameForRole(value.id) === profile) : undefined;
    if (role) saveRoleCatalogSelection(projectId, role.id, { vendorKey, modelKey: selected.modelKey });
    // This explicit action affects this BOT only; it never sets general text.
    const target = stageBotCatalogProvider(profile, vendorKey, runtime, homes);
    persistBotModel(homes(profile), runtime, target);
    writeBotSelection(homes(profile), { version: 1, vendorKey, modelKey: selected.modelKey, ...target });
    return { ok: true };
  }
  if (payload.kind === 'set-bot-reasoning') {
    const effort = String(payload.effort || '').trim();
    if (effort !== 'default' && !effortPattern.test(effort)) throw new Error('Invalid reasoning effort');
    const options = await botModelOptions(profile, payload, rpc, homes);
    const owner = options.providers.find(provider => provider.models.includes(String(payload.model || '')) && (provider.slug === payload.provider || (provider.aliases || []).includes(String(payload.provider || ''))));
    const caps = owner?.capabilities?.[String(payload.model || '')];
    if (!owner) throw new Error('当前模型来源尚未确认，请刷新模型列表后重试');
    if (!isBotEffortSupported(caps || {}, effort)) throw new Error('当前模型不支持这个推理选项');
    if (payload.session_id && effort !== 'default') await rpc(profile, 'config.set', { session_id: payload.session_id, key: 'reasoning', value: effort });
    const { file, doc } = document(profile, homes);
    if (effort === 'default') doc.deleteIn(['agent', 'reasoning_effort']);
    else doc.setIn(['agent', 'reasoning_effort'], effort);
    atomicWrite(file, doc.toString());
    return { ok: true };
  }
  throw new Error('Unsupported BOT model request');
}
