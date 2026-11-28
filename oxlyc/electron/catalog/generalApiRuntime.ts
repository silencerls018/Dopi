import { decryptApiKeyRecord } from "./secrets";
import type { CatalogState } from "./types";
import { endpoint } from "../vendorEndpoint";
import { AstraConfigurationError, modelProviderKind } from '../ai/astraPolicy';
import type { TextApiChoice, TextApiRef, TextApiSelection } from './textApiSelectionContract';
import { assertTextVendorCompatibility, isLegacyNativeTextVendor, NativeTextCompatibilityDisabledError } from '../shared/legacyNativeTextBridge';
import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility';
import { builtinVendorSeed } from './seedBuiltins';

export type RoleApiRuntime = {
  baseUrl: string;
  apiKey: string;
  model: string;
  provider: "custom" | "anthropic" | "openai-codex";
  apiType?: "openai-responses";
};
function allowsAutomaticSelection(meta: unknown): boolean {
  return !meta || typeof meta !== 'object' || (meta as { requiresExplicitSelection?: unknown }).requiresExplicitSelection !== true;
}

/** A bundled endpoint and its preloaded model names provide no evidence of a configured connection. */
export function configuredCatalogVendor(catalog: CatalogState, vendorKey: string): boolean {
  if (catalog.apiKeysByVendor[vendorKey]?.apiKey?.trim()) return true;
  const vendor = catalog.vendors.find(item => item.key === vendorKey);
  if (vendor?.authType !== 'none') return false;
  const url = vendor.baseUrlHint?.trim();
  if (!url) return false;
  const seed = builtinVendorSeed(vendorKey);
  return !seed || seed.authType !== 'none' || (seed.enabled === false && vendor.enabled)
    || url.replace(/\/+$/, '') !== seed.baseUrl.replace(/\/+$/, '');
}

export function resolveCatalogTextApi(catalog: CatalogState, ref: TextApiRef): RoleApiRuntime | null {
  assertTextVendorCompatibility(ref.vendorKey, isNativeTextBridgeEnabled());
  const candidate = catalog.models.find(item => item.vendorKey === ref.vendorKey && item.modelKey === ref.modelKey && item.kind === 'text' && item.enabled);
  const vendor = catalog.vendors.find(item => item.key === ref.vendorKey && item.enabled);
  if (!candidate || !vendor) return null;
  const record = catalog.apiKeysByVendor[ref.vendorKey];
  const apiKey = record?.enabled === false ? '' : decryptApiKeyRecord(record);
  if (vendor.authType !== 'none' && !apiKey) return null;
  if (!String(vendor.baseUrlHint || '').trim()) return null;
  const baseUrl = vendor.providerKind === 'anthropic' ? String(vendor.baseUrlHint || '').trim() : endpoint(vendor, '/v1');
  if (!baseUrl) return null;
  const model = candidate.modelAlias || candidate.modelKey;
  const kind = modelProviderKind(vendor.providerKind || 'openai-compatible', model);
  return {
    apiKey: apiKey || 'no-key-required', baseUrl, model,
    provider: vendor.providerKind === 'anthropic' ? 'anthropic' : 'custom',
    ...(kind === 'openai-responses' ? { apiType: 'openai-responses' as const } : {}),
  };
}

export function textApiSelection(catalog: CatalogState, { includeConfiguredBridges = false } = {}): TextApiSelection {
  const selected = catalog.defaultTextModel || null;
  const compatibility = isNativeTextBridgeEnabled();
  const configured = new Set(catalog.vendors.filter(vendor => configuredCatalogVendor(catalog, vendor.key)).map(vendor => vendor.key));
  const choices: TextApiChoice[] = catalog.models.filter(item => item.kind === 'text'
    && (compatibility || !isLegacyNativeTextVendor(item.vendorKey)
      || (includeConfiguredBridges && !!catalog.apiKeysByVendor[item.vendorKey])
      || (selected?.vendorKey === item.vendorKey && selected.modelKey === item.modelKey))).map(item => {
    const vendor = catalog.vendors.find(v => v.key === item.vendorKey);
    let reason: TextApiChoice['reason'];
    if (!compatibility && isLegacyNativeTextVendor(item.vendorKey)) reason = 'compatibility-disabled';
    else if (!item.enabled || !vendor?.enabled) reason = 'disabled';
    else {
      const record = catalog.apiKeysByVendor[item.vendorKey];
      if (vendor.authType !== 'none' && (record?.enabled === false || !decryptApiKeyRecord(record))) reason = 'missing-key';
      else if (!String(vendor.baseUrlHint || '').trim()) reason = 'missing-url';
      else { try { modelProviderKind(vendor.providerKind || 'openai-compatible', item.modelAlias || item.modelKey); } catch { reason = 'invalid-protocol'; } }
    }
    return { vendorKey: item.vendorKey, modelKey: item.modelKey,
      label: `${vendor?.name || item.vendorKey} · ${item.labelZh || item.modelKey} (${item.modelAlias || item.modelKey})`,
      available: !reason, configured: configured.has(item.vendorKey) || !!catalog.apiKeysByVendor[item.vendorKey]?.apiKey?.trim(), ...(reason ? { reason } : {}) };
  });
  if (!compatibility && selected && isLegacyNativeTextVendor(selected.vendorKey) && !choices.some(item => item.vendorKey === selected.vendorKey && item.modelKey === selected.modelKey)) {
    choices.push({ ...selected, label: `${selected.vendorKey} · ${selected.modelKey}`, available: false,
      configured: configured.has(selected.vendorKey) || !!catalog.apiKeysByVendor[selected.vendorKey]?.apiKey?.trim(), reason: 'compatibility-disabled' });
  }
  const effective = selected
    ? choices.find(item => item.vendorKey === selected.vendorKey && item.modelKey === selected.modelKey && item.available)
    : choices.find(item => item.available && allowsAutomaticSelection(catalog.models.find(model => model.vendorKey === item.vendorKey && model.modelKey === item.modelKey)?.meta));
  return { choices, selected, effective: effective ? { vendorKey: effective.vendorKey, modelKey: effective.modelKey } : null };
}

/** Shared selection policy. Explicit selections fail closed, never switch accounts silently. */
export function resolveGeneralApiRuntimeWithCatalog(
  readCatalog: () => CatalogState,
  preferred?: { vendorKey?: string; modelKey?: string },
): RoleApiRuntime | null {
  try {
    const catalog = readCatalog();
    const compatibility = isNativeTextBridgeEnabled();
    assertTextVendorCompatibility(preferred?.vendorKey, compatibility);
    if (preferred?.vendorKey && preferred.modelKey) return resolveCatalogTextApi(catalog, { vendorKey: preferred.vendorKey, modelKey: preferred.modelKey });
    if (!preferred?.vendorKey && !preferred?.modelKey && catalog.defaultTextModel) return resolveCatalogTextApi(catalog, catalog.defaultTextModel);
    const ordered = catalog.models.filter((item) => item.kind === "text" && item.enabled && (compatibility || !isLegacyNativeTextVendor(item.vendorKey))
      && (preferred?.vendorKey || preferred?.modelKey || allowsAutomaticSelection(item.meta))).sort((a, b) => {
      const score = (item: typeof a) => (preferred?.modelKey === item.modelKey ? 2 : 0)
        + (preferred?.vendorKey === item.vendorKey ? 1 : 0);
      return score(b) - score(a);
    });
    for (const candidate of ordered) {
      const runtime = resolveCatalogTextApi(catalog, candidate);
      if (runtime) return runtime;
    }
  } catch (error) {
    if (error instanceof AstraConfigurationError || error instanceof NativeTextCompatibilityDisabledError) throw error;
    throw new Error('无法读取文本 API 配置；未自动切换到其他 API', { cause: error });
  }
  const apiKey = String(process.env.OXLYC_ONBOARDING_AGENT_KEY || "").trim();
  const baseUrl = String(process.env.OXLYC_ONBOARDING_AGENT_BASE_URL || "").trim();
  const model = String(process.env.OXLYC_ONBOARDING_AGENT_MODEL || "").trim();
  if (!apiKey || !baseUrl || !model) return null;
  return {
    apiKey, baseUrl, model,
    provider: String(process.env.OXLYC_ONBOARDING_AGENT_PROVIDER || "").toLowerCase() === "anthropic" ? "anthropic" : "custom",
    ...(modelProviderKind('openai-compatible', model) === 'openai-responses' ? { apiType: 'openai-responses' as const } : {}),
  };
}
