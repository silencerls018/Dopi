export type BotModelCapabilities = {
  reasoning?: boolean;
  efforts?: string[];
  can_disable_reasoning?: boolean;
  reasoningMode?: 'model';
  actualModel?: string;
  accountReasoningEffort?: string;
};
export type NativeBotModelCapabilities = BotModelCapabilities & { available: boolean };
export const NATIVE_BOT_VENDOR_KEYS = ['qoder-agent', 'workbuddy-agent', 'codex-agent', 'antigravity-agent', 'doubao-agent'] as const;
export const isNativeBotVendor = (key: string) => (NATIVE_BOT_VENDOR_KEYS as readonly string[]).includes(key);

const LEVEL = /^[a-z][a-z0-9_-]{0,31}$/;
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function efforts(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return [...new Set(value.flatMap(item => typeof item === 'string' && LEVEL.test(item) ? [item] : []))];
}

/** Preserve unknown capability information; model names alone are not evidence. */
export function catalogModelCapabilities(meta: unknown): BotModelCapabilities {
  const data = record(meta);
  const caps = record(data.capabilities);
  const reasoning = record(data.reasoning);
  const parameters = Array.isArray(data.supported_parameters) ? data.supported_parameters : undefined;
  const supported = typeof caps.reasoning === 'boolean' ? caps.reasoning
    : typeof data.supports_reasoning === 'boolean' ? data.supports_reasoning
    : parameters ? parameters.some(value => value === 'reasoning' || value === 'reasoning_effort') : undefined;
  const levels = efforts(reasoning.supported_efforts ?? caps.reasoning_efforts ?? record(data.effort).supported_levels);
  return { ...(supported !== undefined ? { reasoning: supported } : {}),
    ...(levels ? { efforts: levels } : {}),
    ...(typeof reasoning.mandatory === 'boolean' ? { can_disable_reasoning: !reasoning.mandatory } : {}) };
}

export function gatewayModelCapabilities(options: unknown, vendorKey: string, vendorName: string, model: string, exactProvider?: string): BotModelCapabilities {
  const rows = record(options).providers;
  if (!Array.isArray(rows)) return {};
  const providers = rows.map(record);
  const identities = (row: Record<string, unknown>) => [row.slug, ...(Array.isArray(row.aliases) ? row.aliases : [])];
  const named = providers.filter(row => row.name === vendorName && !/^(?:custom:)?oxlyc-bot-/.test(String(row.slug)));
  const owner = (exactProvider ? providers.find(row => identities(row).some(value => value === exactProvider || value === exactProvider.replace(/^custom:/, ''))) : undefined)
    || providers.find(row => identities(row).some(value => value === vendorKey || value === `custom:${vendorKey}`))
    || (named.length === 1 ? named[0] : undefined);
  const caps = record(record(owner?.capabilities)[model]);
  const levels = efforts(caps.efforts ?? caps.reasoning_efforts);
  return { ...(typeof caps.reasoning === 'boolean' ? { reasoning: caps.reasoning } : {}),
    ...(levels ? { efforts: levels } : {}),
    ...(typeof caps.can_disable_reasoning === 'boolean' ? { can_disable_reasoning: caps.can_disable_reasoning } : {}) };
}

/** Read-only native discovery, using cached login/model inventories; no completion requests. */
export async function nativeBotModelCapabilities(vendorKey: string): Promise<NativeBotModelCapabilities | null> {
  if (!isNativeBotVendor(vendorKey)) return null;
  const [{ getSettingsRoot }, { readJsonFile }, path] = await Promise.all([
    import('../settings/settingsRoot'), import('../jsonFile'), import('node:path'),
  ]);
  let settings = record(null);
  try { settings = record(readJsonFile(path.join(getSettingsRoot(), `${vendorKey}.json`))); } catch { /* unconfigured */ }
  // A seeded/stale catalog credential is not evidence of an enabled backend.
  if (settings.enabled !== true) return { available: false };
  const ready = (status: { installed: boolean; loggedIn: boolean; enabled: boolean; running: boolean }) =>
    status.installed && status.loggedIn && status.enabled && status.running;
  if (vendorKey === 'doubao-agent') {
    const { getDoubaoAgentStatus } = await import('../ai/doubaoAgent/service');
    const status = await getDoubaoAgentStatus({}, false, true);
    return { available: ready(status), reasoningMode: 'model', reasoning: false };
  }
  if (vendorKey === 'antigravity-agent') {
    const { getAntigravityAgentStatus } = await import('../ai/antigravityAgent/service');
    const status = await getAntigravityAgentStatus({}, false, true);
    return { available: ready(status), reasoningMode: 'model', actualModel: status.model };
  }
  if (vendorKey === 'codex-agent') {
    const { getCodexAgentStatus } = await import('../ai/codexAgent/service');
    const status = await getCodexAgentStatus({}, false, true);
    const selected = status.modelOptions?.find(model => status.model ? model.id === status.model : model.isDefault);
    const levels = selected?.supportedReasoningEfforts?.map(value => value.reasoningEffort);
    return { available: ready(status), actualModel: selected?.id || status.model, accountReasoningEffort: status.reasoningEffort || 'default', ...(levels ? { reasoning: levels.length > 0, efforts: efforts(levels) } : {}) };
  }
  if (vendorKey === 'qoder-agent' || vendorKey === 'workbuddy-agent') {
    const status = vendorKey === 'qoder-agent'
      ? await (await import('../ai/qoderAgent/service')).getQoderAgentStatus(undefined, false, true)
      : await (await import('../ai/workbuddyAgent/service')).getWorkBuddyAgentStatus(false, {}, true);
    const levels = efforts(status.reasoningEfforts);
    return { available: ready(status), actualModel: status.model, accountReasoningEffort: status.reasoningEffort || 'default', ...(levels ? { reasoning: levels.length > 0, efforts: levels } : {}) };
  }
  return null;
}

export function isBotEffortSupported(caps: BotModelCapabilities, effort: string): boolean {
  if (!effort || effort === 'default') return true;
  if (caps.reasoningMode === 'model' || caps.reasoning === false) return false;
  if (effort === 'none') return caps.can_disable_reasoning === true || caps.can_disable_reasoning !== false && (!caps.efforts || caps.efforts.includes(effort));
  return !caps.efforts || caps.efforts.includes(effort);
}
