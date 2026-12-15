import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { readCatalog } from '../catalog/catalogStore';
import { resolveCatalogTextApi, type RoleApiRuntime } from '../catalog/generalApiRuntime';
import { BOT_PICKER_PROVIDER_KEY, LOOPBACK_ENDPOINT_PROVIDER_KEY } from '../ai/hermes/modelRuntimeConfig';
import { renameSyncWithRetry } from '../jsonFile';
import { assertTextVendorCompatibility, isLegacyNativeTextVendor, LEGACY_NATIVE_TEXT_VENDORS, NativeTextCompatibilityDisabledError } from '../shared/legacyNativeTextBridge';
import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility';

export const BOT_SELECTION_FILE = '.oxlyc-bot-model-selection.json';
export const catalogProviderName = (vendor: string) => `oxlyc-bot-${crypto.createHash('sha256').update(vendor).digest('hex').slice(0, 16)}`;
const legacyBridgeProviders = new Set(['openai-api', 'custom', 'oxlyc-loopback', 'oxlyc-bot-text']);
export function legacyBotModelVendor(target: { provider?: unknown; model?: unknown }, doc?: ReturnType<typeof modelDocument>['doc']): string | undefined {
  const provider = String(target.provider || '').replace(/^custom:/, '');
  if (provider === 'openai-codex' || provider === 'codex-login') return provider;
  const vendor = LEGACY_NATIVE_TEXT_VENDORS.find(key => provider === key || provider === `oxlyc-catalog:${key}` || provider === catalogProviderName(key));
  if (vendor) return vendor;
  if (legacyBridgeProviders.has(provider) && isLegacyNativeTextVendor(target.model)) return String(target.model);
  const oldModel = doc?.getIn(['providers', provider, 'default_model']);
  if (isLegacyNativeTextVendor(oldModel) && (!target.model || target.model === oldModel)) {
    try {
      const endpoint = new URL(String(doc?.getIn(['providers', provider, 'base_url'])));
      if (endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) return String(oldModel);
    } catch { /* A non-URL is not evidence of a local bridge. */ }
  }
  return undefined;
}
export function assertActiveBotModel(target: { provider?: unknown; model?: unknown }, doc?: ReturnType<typeof modelDocument>['doc']): void {
  if (isNativeTextBridgeEnabled()) return;
  const retired = legacyBotModelVendor(target, doc);
  if (retired) throw new NativeTextCompatibilityDisabledError(retired);
}
export function modelDocument(home: string) {
  const file = path.join(home, 'config.yaml');
  const doc = parseDocument(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}');
  if (doc.errors.length) throw new Error('机器人配置无法解析，未覆盖原配置');
  return { file, doc };
}
export function atomicModelWrite(file: string, text: string) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, text, 'utf8'); renameSyncWithRetry(temporary, file); }
  finally { try { fs.rmSync(temporary, { force: true }); } catch { /* Preserve the original write error. */ } }
}
export type BotModelTarget = { model: string; provider: string; reasoningEffort?: string };
export type BotModelSelection = Partial<BotModelTarget> & { version?: number; source?: string; vendorKey?: string; modelKey?: string; globalRevision?: number; selectionId?: string };
export function readBotSelection(home: string): BotModelSelection {
  const file = path.join(home, BOT_SELECTION_FILE);
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('机器人默认模型记录无法解析，未覆盖原选择'); }
}

/** Stage a named endpoint without touching defaults or generic credentials. */
export function stageBotProvider(home: string, vendorKey: string, runtime: RoleApiRuntime) {
  assertTextVendorCompatibility(vendorKey, isNativeTextBridgeEnabled());
  const name = catalogProviderName(vendorKey);
  const keyEnv = `OXLYC_BOT_${name.slice('oxlyc-bot-'.length).toUpperCase()}_API_KEY`;
  const { file, doc } = modelDocument(home);
  doc.setIn(['providers', name], { base_url: runtime.baseUrl,
    transport: runtime.provider === 'anthropic' ? 'anthropic_messages' : runtime.apiType === 'openai-responses' ? 'codex_responses' : 'chat_completions',
    key_env: keyEnv, default_model: runtime.model });
  const envFile = path.join(home, '.env');
  const previous = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  const line = `${keyEnv}=${JSON.stringify(runtime.apiKey)}\n`;
  const pattern = new RegExp(`^${keyEnv}=.*(?:\\r?\\n|$)`, 'm');
  atomicModelWrite(envFile, pattern.test(previous) ? previous.replace(pattern, () => line) : `${previous}${previous && !previous.endsWith('\n') ? '\n' : ''}${line}`);
  atomicModelWrite(file, doc.toString());
  return { model: runtime.model, provider: `custom:${name}` };
}
export function persistBotModel(home: string, runtime: RoleApiRuntime, target: { model: string; provider: string }) {
  const { file, doc } = modelDocument(home);
  assertActiveBotModel(target, doc);
  doc.setIn(['model', 'default'], target.model);
  doc.setIn(['model', 'provider'], target.provider);
  doc.setIn(['model', 'base_url'], runtime.baseUrl);
  doc.deleteIn(['model', 'api_mode']);
  doc.deleteIn(['model', 'openai_runtime']);
  // The staged account has its own credential reference. Older runtime writers
  // used these shared entries; retaining them creates duplicate/stale choices.
  doc.deleteIn(['providers', LOOPBACK_ENDPOINT_PROVIDER_KEY]);
  doc.deleteIn(['providers', BOT_PICKER_PROVIDER_KEY]);
  atomicModelWrite(file, doc.toString());
}

export function writeBotSelection(home: string, selection: BotModelSelection): void {
  assertTextVendorCompatibility(selection.vendorKey, isNativeTextBridgeEnabled());
  assertActiveBotModel(selection, modelDocument(home).doc);
  atomicModelWrite(path.join(home, BOT_SELECTION_FILE), JSON.stringify({ ...selection,
    globalRevision: readCatalog().botModelRevision || 0, selectionId: crypto.randomUUID() }) + '\n');
}

/** Use Hermes' existing config resolver, including future provider-specific tiers. */
export function persistBotReasoning(home: string, model: string, effort: string): void {
  const { file, doc } = modelDocument(home);
  const value = effort === 'default' ? undefined : /^(none|minimal|low|medium|high|xhigh|max|ultra)$/.test(effort)
    ? effort : { enabled: true, effort };
  if (value === undefined) { if (doc.hasIn(['agent', 'reasoning_effort'])) doc.deleteIn(['agent', 'reasoning_effort']); }
  else doc.setIn(['agent', 'reasoning_effort'], value);
  // The old per-model override outranks the general setting in native Hermes.
  // Retire only aliases of the model the user is configuring.
  const normalize = (key: string) => key.split('/').at(-1)!.replace(/\.(?=\d)/g, '-');
  const overrides = doc.getIn(['agent', 'reasoning_overrides']) as { toJSON?: () => Record<string, unknown> } | undefined;
  for (const key of Object.keys(overrides?.toJSON?.() || {})) {
    if (normalize(key) === normalize(model)) doc.deleteIn(['agent', 'reasoning_overrides', key]);
  }
  atomicModelWrite(file, doc.toString());
}

/** A local pick remains authoritative until the NEXT explicit global action. */
export function syncSavedBotModel(home: string, options: { allowUnavailable?: boolean; officialWebapp?: boolean } = {}): boolean {
  try {
    const catalog = readCatalog();
    let saved = readBotSelection(home);
    const revision = catalog.botModelRevision || 0;
    if (revision > (saved.globalRevision || 0) && catalog.defaultTextModel) {
      assertTextVendorCompatibility(catalog.defaultTextModel.vendorKey, isNativeTextBridgeEnabled());
      saved = { version: 1, source: 'global', ...catalog.defaultTextModel, reasoningEffort: catalog.defaultTextReasoningEffort || 'default', globalRevision: revision, selectionId: `global:${revision}` };
      const runtime = resolveCatalogTextApi(catalog, catalog.defaultTextModel);
      if (!runtime) {
        if (options.allowUnavailable) return true; // Keep the saved choice; never fall through to a different model.
        throw new Error('全局 BOT 模型不可用，请检查默认文本模型设置');
      }
      const target = stageBotProvider(home, catalog.defaultTextModel.vendorKey, runtime);
      persistBotModel(home, runtime, target);
      persistBotReasoning(home, target.model, saved.reasoningEffort!);
      atomicModelWrite(path.join(home, BOT_SELECTION_FILE), JSON.stringify({ ...saved, ...target }) + '\n');
      return true;
    }
    const { doc } = modelDocument(home);
    // The official Webapp writes the profile directly. A newer explicit global revision above still wins.
    if (options.officialWebapp && saved.version === 1 && saved.provider && saved.model) {
      const provider = doc.getIn(['model', 'provider']), model = doc.getIn(['model', 'default']);
      if (typeof provider === 'string' && provider && typeof model === 'string' && model &&
          (provider !== saved.provider || model !== saved.model)) {
        // Older builds refreshed catalog aliases in config without updating the saved name.
        const catalogTarget = provider === saved.provider && saved.vendorKey && saved.modelKey
          ? resolveCatalogTextApi(catalog, { vendorKey: saved.vendorKey, modelKey: saved.modelKey }) : null;
        if (catalogTarget?.model !== model) {
          writeBotSelection(home, { version: 2, source: 'hermes', provider, model });
          return true;
        }
      }
    }
    assertTextVendorCompatibility(saved.vendorKey, isNativeTextBridgeEnabled());
    assertActiveBotModel({ model: saved.model || doc.getIn(['model', 'default']), provider: saved.provider || doc.getIn(['model', 'provider']) }, doc);
    // Hermes owns defaults saved through one of its native providers. Leave its
    // current on-disk configuration authoritative through later Oxlyc bootstrap.
    if (saved.version === 2 && saved.source === 'hermes') return true;
    if (saved.version !== 1) return false;
    if (!saved.vendorKey || !saved.modelKey) throw new Error('机器人默认模型记录不完整，未自动更换模型');
    const runtime = resolveCatalogTextApi(catalog, { vendorKey: saved.vendorKey, modelKey: saved.modelKey });
    if (!runtime) {
      if (options.allowUnavailable) return true;
      throw new Error('机器人默认模型当前不可用，请检查对应账号或模型设置');
    }
    const target = stageBotProvider(home, saved.vendorKey, runtime);
    persistBotModel(home, runtime, target);
    if (saved.provider !== target.provider || saved.model !== target.model) {
      atomicModelWrite(path.join(home, BOT_SELECTION_FILE), JSON.stringify({ ...saved, ...target }) + '\n');
    }
    return true;
  } catch (error) {
    // Bootstrap may show the existing history and settings, but must not rewrite
    // a disabled compatibility choice or quietly substitute another model. Turns fail closed.
    if (options.allowUnavailable && error instanceof NativeTextCompatibilityDisabledError) return true;
    throw error;
  }
}

export function desiredBotModel(home: string): (BotModelTarget & { selectionId: string }) | null {
  // History/bootstrap may proceed while an account is offline. A new model turn
  // still validates the saved selection, even when its revision has not changed.
  syncSavedBotModel(home);
  const saved = readBotSelection(home);
  if (!saved.selectionId) return null; // Preserve legacy sessions until a user makes a selection.
  const { doc } = modelDocument(home);
  const model = String(doc.getIn(['model', 'default']) || '');
  const provider = String(doc.getIn(['model', 'provider']) || '');
  return model && provider ? { model, provider, selectionId: saved.selectionId,
    ...(saved.reasoningEffort !== undefined ? { reasoningEffort: saved.reasoningEffort } : {}) } : null;
}

/** Persist a confirmed manual picker action for this BOT only. No transcript/queue writes. */
export function saveBotModelTarget(home: string, target: BotModelTarget): void {
  assertActiveBotModel(target, modelDocument(home).doc);
  const catalog = readCatalog();
  const reasoningEffort = target.reasoningEffort ?? readBotSelection(home).reasoningEffort;
  if (target.reasoningEffort !== undefined) persistBotReasoning(home, target.model, target.reasoningEffort);
  const vendor = catalog.vendors.find(row => target.provider === `custom:${catalogProviderName(row.key)}`);
  const model = vendor && catalog.models.find(row => row.vendorKey === vendor.key && (row.modelAlias || row.modelKey) === target.model && row.kind === 'text' && row.enabled);
  const runtime = model && resolveCatalogTextApi(catalog, { vendorKey: model.vendorKey, modelKey: model.modelKey });
  if (runtime && model) {
    persistBotModel(home, runtime, target);
    writeBotSelection(home, { version: 1, vendorKey: model.vendorKey, modelKey: model.modelKey, ...target, ...(reasoningEffort !== undefined ? { reasoningEffort } : {}) });
  } else {
    const { file, doc } = modelDocument(home);
    doc.setIn(['model', 'default'], target.model);
    doc.setIn(['model', 'provider'], target.provider);
    const baseUrl = target.provider.startsWith('custom:') ? doc.getIn(['providers', target.provider.slice(7), 'base_url']) : undefined;
    if (baseUrl) doc.setIn(['model', 'base_url'], baseUrl); else doc.deleteIn(['model', 'base_url']);
    doc.deleteIn(['model', 'api_mode']); doc.deleteIn(['model', 'openai_runtime']);
    atomicModelWrite(file, doc.toString());
    writeBotSelection(home, { version: 2, source: 'hermes', ...target, ...(reasoningEffort !== undefined ? { reasoningEffort } : {}) });
  }
}
