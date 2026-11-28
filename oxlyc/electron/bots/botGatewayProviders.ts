import type { modelDocument } from './botModelConfig';
import { catalogProviderName, legacyBotModelVendor } from './botModelConfig';
import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility';
import { isNativeBotVendor, type BotModelCapabilities } from './desktopBotModelCapabilities';

type Provider = { slug: string; name: string; models: string[]; aliases?: string[]; capabilities?: Record<string, BotModelCapabilities>; [key: string]: unknown };
type Document = ReturnType<typeof modelDocument>['doc'];
const managedName = /^(?:custom:)?oxlyc-bot-[a-f0-9]{16}$/;
const legacyNames = new Set(['openai-api', 'custom', 'oxlyc-loopback', 'oxlyc-bot-text']);
function loopback(value: unknown): boolean {
  try { const url = new URL(String(value)); return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname); }
  catch { return false; }
}

/** Collapse only Oxlyc's native bridge aliases. Identical model names under
 * separate API accounts remain separate, including official OpenAI models. */
export function reconcileBotGatewayProviders(providers: Provider[], doc: Document, availableVendors: Set<string>): Provider[] {
  const managed = new Set([...availableVendors].map(catalogProviderName));
  if (!isNativeTextBridgeEnabled()) return providers.flatMap(row => {
    const bare = row.slug.replace(/^custom:/, '');
    if (legacyBotModelVendor({ provider: row.slug }, doc) || (managedName.test(row.slug) && !managed.has(bare))) return [];
    const models = row.models.filter(model => !legacyBotModelVendor({ provider: row.slug, model }, doc));
    if (!models.length) return [];
    return [{ ...row, models, ...(row.aliases ? { aliases: row.aliases.filter(provider => !legacyBotModelVendor({ provider }, doc)) } : {}) }];
  });
  const result: Provider[] = [];
  const nativeRows = new Map<string, Provider>();
  for (const row of providers) {
    const bare = row.slug.replace(/^custom:/, '');
    if (managedName.test(row.slug) && !managed.has(bare)) continue;
    const endpoint = row.base_url ?? doc.getIn(['providers', bare, 'base_url']);
    const legacy = legacyNames.has(bare) && (loopback(endpoint) || bare === 'openai-api' || bare === 'custom');
    const remaining: string[] = [];
    for (const model of row.models) {
      const inheritedLocal = loopback(doc.getIn(['model', 'base_url']))
        || (loopback(doc.getIn(['providers', 'oxlyc-loopback', 'base_url'])) && doc.getIn(['providers', 'oxlyc-loopback', 'default_model']) === model);
      // The generic OpenAI row can outlive its old loopback YAML entry. These
      // reserved bridge IDs are ours; normal OpenAI model IDs stay untouched.
      const native = isNativeBotVendor(model) && (isNativeBotVendor(bare) || (legacy && (loopback(endpoint) || (!endpoint && (inheritedLocal || bare === 'openai-api')))));
      if (!native) { remaining.push(model); continue; }
      if (!availableVendors.has(model)) continue;
      const slug = `custom:${catalogProviderName(model)}`;
      const previous = nativeRows.get(slug);
      nativeRows.set(slug, { ...row, ...previous, slug, models: [...new Set([...(previous?.models || []), model])],
        aliases: [...new Set([slug, catalogProviderName(model), row.slug, ...(row.aliases || []), ...(previous?.aliases || [])])],
        capabilities: { ...row.capabilities, ...previous?.capabilities } });
    }
    if (remaining.length) result.push({ ...row, models: remaining });
  }
  // Include aliases from both the legacy rows and any newer staged entry.
  for (const row of result) {
    const slug = `custom:${row.slug.replace(/^custom:/, '')}`;
    const native = nativeRows.get(slug);
    if (!native) continue;
    native.aliases = [...new Set([...(native.aliases || []), row.slug, ...(row.aliases || [])])];
    native.capabilities = { ...native.capabilities, ...row.capabilities };
    native.models = [...new Set([...native.models, ...row.models])];
  }
  return [...nativeRows.values(), ...result.filter(row => !nativeRows.has(`custom:${row.slug.replace(/^custom:/, '')}`))];
}
