import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseDocument, stringify } from 'yaml';
import { configuredHermesProfiles } from '../capabilityCore/hermesMcpRegistration';
import { onCatalogCommitted } from '../catalog/catalogPersistence';
import { extractVendorExtraHeaders, readCatalog } from '../catalog/catalogStore';
import { configuredCatalogVendor, resolveCatalogTextApi } from '../catalog/generalApiRuntime';
import type { CatalogState } from '../catalog/types';
import { AstraConfigurationError } from '../ai/astraPolicy';
import { renameSyncWithRetry } from '../jsonFile';
import { getSettingsRoot } from '../settings/settingsRoot';
import { isLegacyNativeTextVendor, LEGACY_NATIVE_TEXT_VENDORS } from '../shared/legacyNativeTextBridge';
import { botProviderKeyEnv, botTransport, catalogProviderName } from './botCatalogProvider';

type Provider = {
  name: string; base_url: string; transport: string; key_env: string;
  default_model: string; models: Record<string, object>; discover_models: false;
  extra_headers?: Record<string, string>;
};
const legacyAccounts = new Set(LEGACY_NATIVE_TEXT_VENDORS.map(catalogProviderName));

/** Only declare providers. The model block, preferences, sessions and native
 * account settings belong to Hermes and may differ between profiles. */
export function canvasBotCatalog(catalog: CatalogState) {
  const providers: Record<string, Provider> = {};
  const credentials = new Map<string, string>();
  const labels = new Set<string>();
  for (const vendor of catalog.vendors) {
    if (!vendor.enabled || isLegacyNativeTextVendor(vendor.key) || !configuredCatalogVendor(catalog, vendor.key)) continue;
    const url = URL.parse(vendor.baseUrlHint || '');
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    const groups = new Map<string, Provider>();
    for (const item of catalog.models) {
      if (item.vendorKey !== vendor.key || item.kind !== 'text' || !item.enabled) continue;
      let runtime;
      try { runtime = resolveCatalogTextApi(catalog, item); }
      catch (error) {
        if (error instanceof AstraConfigurationError) continue;
        throw error;
      }
      if (!runtime || !runtime.model.trim() || /[\r\n\0]/.test(runtime.apiKey)) continue;
      const transport = botTransport(runtime);
      let group = groups.get(transport);
      if (!group) {
        const keyEnv = botProviderKeyEnv(catalogProviderName(vendor.key));
        const headers = extractVendorExtraHeaders(vendor);
        group = { name: vendor.name.trim() || vendor.key, base_url: runtime.baseUrl, transport,
          key_env: keyEnv, default_model: runtime.model, models: Object.create(null), discover_models: false,
          ...(headers ? { extra_headers: headers } : {}) };
        groups.set(transport, group);
        credentials.set(keyEnv, runtime.apiKey);
      }
      group.models[runtime.model] = {};
      if (catalog.defaultTextModel?.vendorKey === vendor.key && catalog.defaultTextModel.modelKey === item.modelKey) {
        group.default_model = runtime.model;
      }
    }
    for (const [transport, group] of groups) {
      // A catalog may mix chat and Responses models on one relay account.
      // Keep the original alias for the vendor's normal protocol.
      const split = groups.size > 1;
      const primary = !split || transport === 'chat_completions';
      const slug = catalogProviderName(primary ? vendor.key : vendor.key + '\0' + transport);
      const protocol = split ? (primary ? ' Chat' : ' Responses') : '';
      const label = `${group.name}${protocol} · Dopi`;
      group.name = labels.has(label.toLowerCase()) ? `${slug.slice(-6)} · ${label}` : label;
      labels.add(group.name.toLowerCase());
      providers[slug] = group;
    }
  }
  return { providers, credentials };
}

// An earlier release staged a selected account directly in the profile. Mask
// only those exact Dopi-owned entries if the account was removed or disabled.
function stagedAccounts(home: string) {
  const names = new Set<string>();
  for (const profile of configuredHermesProfiles(home)) {
    const file = path.join(profile.home, 'config.yaml');
    if (!fs.lstatSync(file).isFile()) continue;
    const source = fs.readFileSync(file, 'utf8');
    if (!source.includes('OXLYC_BOT_')) continue;
    const doc = parseDocument(source);
    if (doc.errors.length) continue;
    for (const slug of source.match(/oxlyc-bot-[a-f0-9]{16}\b/g) || []) {
      if (!legacyAccounts.has(slug) && doc.getIn(['providers', slug, 'key_env']) === botProviderKeyEnv(slug)) names.add(slug);
    }
  }
  return names;
}

function replacePrivateFile(file: string, body: string) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === body) return;
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, body, { mode: 0o600, flag: 'wx' });
    renameSyncWithRetry(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

/** Hermes 1.1 reads the managed config and credential layer on each profile
 * lookup. Use a single private runtime directory outside all project trees.
 * Never take over an administrator's own managed directory. */
export class BotCatalogOverlay {
  private readonly dir: string;
  private readonly staged = new Set<string>();
  private unsubscribe?: () => void;
  private retry?: NodeJS.Timeout;

  constructor(settings = getSettingsRoot()) {
    this.dir = path.join(settings, 'bot-catalog-runtime');
    // Don't prevent the whole canvas from starting if a leftover runtime
    // file is locked. The first project launch must still write a fresh pair.
    try { this.clearFiles(); }
    catch { console.warn('[bots] 上次运行的临时模型配置暂时无法清理。'); }
  }

  environment(home: string): NodeJS.ProcessEnv {
    if (process.env.HERMES_MANAGED_DIR?.trim() || (process.platform !== 'win32' && fs.existsSync('/etc/hermes'))) return {};
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const slug of stagedAccounts(home)) this.staged.add(slug);
    this.write();
    this.unsubscribe ??= onCatalogCommitted(() => this.refresh());
    return { HERMES_MANAGED_DIR: this.dir };
  }

  refresh() {
    if (!this.unsubscribe) return;
    clearTimeout(this.retry);
    try { this.write(); }
    catch {
      // Do not log the catalog or a YAML parsing exception containing credentials.
      console.warn('[bots] 画布模型列表同步失败，稍后重试。');
      this.retry = setTimeout(() => this.refresh(), 5000);
      this.retry.unref();
    }
  }

  private write() {
    if (!fs.lstatSync(this.dir).isDirectory()) throw new Error('BOT 模型配置目录不可用');
    const { providers, credentials } = canvasBotCatalog(readCatalog());
    const entries: Record<string, Provider | { enabled: false }> = { ...providers };
    for (const name of this.staged) if (!entries[name]) entries[name] = { enabled: false };
    const config = stringify({ providers: entries }, { lineWidth: 0 });
    const env = [...credentials].map(([key, value]) => `${key}=${JSON.stringify(value)}\n`).join('');
    replacePrivateFile(path.join(this.dir, '.env'), env);
    replacePrivateFile(path.join(this.dir, 'config.yaml'), config);
  }

  private clearFiles() {
    if (process.env.HERMES_MANAGED_DIR && path.resolve(process.env.HERMES_MANAGED_DIR) === this.dir) return;
    if (!fs.existsSync(this.dir) || !fs.lstatSync(this.dir).isDirectory()) return;
    for (const name of fs.readdirSync(this.dir)) {
      if (/^(?:\.env|config\.yaml)(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name)) {
        fs.rmSync(path.join(this.dir, name), { force: true });
      }
    }
  }

  close() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearTimeout(this.retry);
    this.clearFiles();
  }
}
