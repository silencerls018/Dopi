import { readCatalog } from '../catalog/catalogStore';
import { textApiSelection } from '../catalog/generalApiRuntime';
import type { TextApiReasoning, TextApiRef } from '../catalog/textApiSelectionContract';
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager';
import { hermesActiveProfile, hermesRoot } from '../ai/hermes/hermesHome';
import { catalogProviderName } from './botModelConfig';
import { catalogModelCapabilities, gatewayModelCapabilities, nativeBotModelCapabilities, isNativeBotVendor, type BotModelCapabilities } from './desktopBotModelCapabilities';
import { discoveredTextModelReasoning } from './textModelReasoningDiscovery';

/** Only offer levels declared by this connection; a generic Hermes scale is not model support. */
export function reasoningChoices(caps: BotModelCapabilities): Omit<TextApiReasoning, 'selected'> {
  const efforts = caps.efforts ?? [];
  const state = caps.reasoningMode === 'model' ? 'model' : caps.reasoning === false ? 'unsupported'
    : efforts?.length || caps.can_disable_reasoning === true ? 'available' : 'unknown';
  const levels = state === 'available' ? [...(efforts || []), ...(caps.can_disable_reasoning === true ? ['none'] : [])]
    .filter(value => /^[a-z][a-z0-9_-]{0,31}$/.test(value) && (value !== 'none' || caps.can_disable_reasoning !== false)) : [];
  return { state, options: [...new Set(['default', ...levels])], ...(caps.actualModel ? { actualModel: caps.actualModel } : {}) };
}

export type ReasoningLookup = 'connected-only' | 'start-if-needed';

async function gatewayOptions(lookup: ReasoningLookup) {
  if (lookup === 'connected-only') return hermesRuntimeManager.readConnectedModelOptions(8_000);
  const route = hermesRuntimeManager.startedDesktopRoutes()[0];
  return route && route.home !== hermesRoot()
    ? hermesRuntimeManager.requestHomeDesktopRpc(route.home, route.profile, 'model.options', {}, 8_000)
    : hermesRuntimeManager.requestProfileDesktopRpc(route?.profile || hermesActiveProfile(), 'model.options', {}, 8_000);
}

export async function globalReasoningChoices(ref: TextApiRef, lookup: ReasoningLookup = 'start-if-needed'): Promise<Omit<TextApiReasoning, 'selected'>> {
  const catalog = readCatalog();
  const model = catalog.models.find(row => row.vendorKey === ref.vendorKey && row.modelKey === ref.modelKey);
  const vendor = catalog.vendors.find(row => row.key === ref.vendorKey);
  let caps = catalogModelCapabilities(model?.meta);
  if (isNativeBotVendor(ref.vendorKey)) {
    const native = await nativeBotModelCapabilities(ref.vendorKey).catch(() => null);
    // An unavailable native account must not advertise stale catalog tiers.
    caps = native?.available ? native : {};
  } else {
    const discovered = await discoveredTextModelReasoning(ref.vendorKey, model?.modelAlias || ref.modelKey);
    if (discovered) return reasoningChoices(discovered);
    try {
      const options = await gatewayOptions(lookup);
      caps = { ...caps, ...gatewayModelCapabilities(options, ref.vendorKey, vendor?.name || ref.vendorKey,
        model?.modelAlias || ref.modelKey, `custom:${catalogProviderName(ref.vendorKey)}`) };
    } catch { /* Catalog metadata remains usable when the gateway is unavailable. */ }
  }
  const choices = reasoningChoices(caps);
  return { ...choices, ...(isNativeBotVendor(ref.vendorKey) ? { managedByAccount: true,
    accountReasoningEffort: caps.accountReasoningEffort || 'default' } : {}) };
}

export async function globalTextApiSelection() {
  const catalog = readCatalog(), selection = textApiSelection(catalog);
  return { ...selection, ...(selection.effective ? { reasoning: {
    ...await globalReasoningChoices(selection.effective), selected: catalog.defaultTextReasoningEffort || 'default',
  } } : {}) };
}
