import { isMap, isScalar, parseDocument } from 'yaml';
import { astraEffort, isAstraModel } from '../astraPolicy';

export const RESPONSES_PROVIDER = 'custom:oxlyc-responses';
export const RESPONSES_KEY_ENV = 'OXLYC_RESPONSES_API_KEY';
/** Hermes 的 providers 清单里本 app 独占的那一格回环端点（见 withLoopbackEndpointProvider）。 */
export const LOOPBACK_ENDPOINT_PROVIDER_KEY = 'oxlyc-loopback';
export const BOT_PICKER_PROVIDER_KEY = 'oxlyc-bot-text';
export type ProfileModelRuntime = {
  provider: string; model: string; baseUrl?: string; apiType?: 'openai-responses';
  /** 仅回环端点用：Hermes 不会把 .env 的 key 发给非官方主机，见 withLoopbackEndpointProvider。 */
  apiKey?: string;
};

/** 只有真正的本机地址才算回环：远程供应商的 key 绝不能内联进 config.yaml。 */
function isLoopbackHttpUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]');
  } catch {
    return false;
  }
}

/**
 * Hermes 有意的凭据外泄防护（GHSA-76xc-57q6-vm5m）：`provider: custom` 只在主机名命中
 * openai.com / openrouter.ai 时认通用 OPENAI_API_KEY，其余主机改读从主机名派生的
 * `<VENDOR>_API_KEY`，而派生规则明确跳过 IP / localhost / 带端口的地址。
 * 所以指向 http://127.0.0.1:PORT 的后端**永远拿不到 .env 里的 key**，Hermes 会用哨兵
 * `no-key-required` 顶上去发请求（真机表现：回环端点收到 15 位 Bearer → 401）。
 * 唯一被认可的带 key 接法是 config.yaml 的 `providers.<name>` 条目：base_url 对得上时
 * Hermes 走 credential pool（source: pool:custom:<name>），直接取条目里的 api_key，不做主机门控。
 * key 换掉/地址换掉都要重写，故每次同步都覆盖同一格；离开回环端点时删掉它。
 */
function withLoopbackEndpointProvider(doc: ReturnType<typeof modelDocument>, runtime: ProfileModelRuntime): void {
  const path = ['providers', LOOPBACK_ENDPOINT_PROVIDER_KEY];
  const inlineKey = isLoopbackHttpUrl(runtime.baseUrl) && !isPlaceholderApiKey(runtime.apiKey) ? String(runtime.apiKey).trim() : '';
  if (inlineKey) {
    doc.setIn(path, { base_url: runtime.baseUrl, transport: 'chat_completions', api_key: inlineKey, default_model: runtime.model });
    return;
  }
  if (doc.hasIn(path)) doc.deleteIn(path);
}

function isPlaceholderApiKey(apiKey: string | undefined): boolean {
  const value = String(apiKey || '').trim();
  return !value || value === 'no-key-required' || value.length < 4;
}

/** Migrate the old cursor-based writer's duplicate owned keys, never discard
 * unrelated YAML errors or merge arbitrary user objects. The last nonempty
 * scalar is the old writer's effective value; explicit runtime wins on write. */
function modelDocument(text: string) {
  const doc = parseDocument(text || '{}');
  if (!isMap(doc.contents)) throw new Error('角色模型配置必须是 YAML 对象');
  const model = doc.get('model', true);
  const repairedPositions = new Set<number>();
  if (isMap(model)) {
    for (const key of ['default', 'provider', 'base_url', 'api_mode', 'openai_runtime']) {
      const pairs = model.items.filter(pair => isScalar(pair.key) && pair.key.value === key);
      if (pairs.length < 2 || pairs.some(pair => !isScalar(pair.value) && pair.value !== null)) continue;
      const selected = [...pairs].reverse().find(pair => isScalar(pair.value) && String(pair.value.value ?? '').trim()) ?? pairs.at(-1)!;
      for (const pair of pairs.slice(1)) {
        if (isScalar(pair.key) && pair.key.range) repairedPositions.add(pair.key.range[0]);
      }
      // Keep the first key's location/comments, replace only its value.
      pairs[0].value = selected.value;
      model.items = model.items.filter(pair => !pairs.slice(1).includes(pair));
    }
  }
  doc.errors = doc.errors.filter(error => !(error.code === 'DUPLICATE_KEY' && repairedPositions.has(error.pos[0])));
  if (doc.errors.length) throw new Error(`角色模型配置无法解析（${doc.errors[0].code}）；未覆盖原配置`);
  return doc;
}

export function hermesModelProvider(runtime: ProfileModelRuntime): string {
  if (runtime.provider === 'openai-codex' || runtime.provider === 'anthropic') return runtime.provider;
  if (runtime.apiType === 'openai-responses' || runtime.provider === RESPONSES_PROVIDER || (runtime.provider === 'custom' && isAstraModel(runtime.model))) return RESPONSES_PROVIDER;
  // Only the official Chat endpoint may use the native DeepSeek wire policy.
  // Never infer a relay's protocol or replace its endpoint from a model name.
  if (runtime.provider === 'custom') {
    try {
      const url = new URL(runtime.baseUrl || '');
      if (url.protocol === 'https:' && url.hostname === 'api.deepseek.com' && !url.port
        && /^\/(?:v1\/?|beta\/?)?$/.test(url.pathname)) return 'deepseek';
    } catch { /* User/custom endpoints retain their existing provider. */ }
  }
  return runtime.provider;
}

/** Upgrade legacy owned duplicates even before an API is selected or a gateway starts. */
export function migrateProfileModelConfig(text: string): string {
  if (!parseDocument(text || '{}').errors.length) return text;
  return modelDocument(text).toString();
}

/** Update only owned YAML paths, retaining other providers, comments and nested settings. */
export function writeProfileModelRuntime(text: string, runtime: ProfileModelRuntime): string {
  const doc = modelDocument(text);
  // A BOT menu endpoint is rebuilt after sync. Other runtime writers must not
  // leave its old endpoint pointing at the new profile's credential env.
  if (doc.hasIn(['providers', BOT_PICKER_PROVIDER_KEY])) doc.deleteIn(['providers', BOT_PICKER_PROVIDER_KEY]);
  const provider = hermesModelProvider(runtime);
  doc.setIn(['model', 'provider'], provider);
  doc.setIn(['model', 'default'], runtime.model);
  // Avoid stale transport or CLI-runtime overrides leaking across a model switch.
  doc.deleteIn(['model', 'api_mode']);
  doc.deleteIn(['model', 'openai_runtime']);
  if (runtime.baseUrl && provider !== 'openai-codex') doc.setIn(['model', 'base_url'], runtime.baseUrl);
  else doc.deleteIn(['model', 'base_url']);
  if (provider === RESPONSES_PROVIDER) {
    doc.setIn(['model', 'api_mode'], 'codex_responses');
    doc.setIn(['providers', 'oxlyc-responses'], {
      base_url: runtime.baseUrl, transport: 'codex_responses',
      key_env: RESPONSES_KEY_ENV, default_model: runtime.model,
    });
  } else {
    if (doc.hasIn(['providers', 'oxlyc-responses'])) doc.deleteIn(['providers', 'oxlyc-responses']);
  }
  withLoopbackEndpointProvider(doc, runtime);
  if (isAstraModel(runtime.model)) {
    const effort = doc.getIn(['agent', 'reasoning_effort']);
    doc.setIn(['agent', 'reasoning_effort'], astraEffort(effort));
    for (const key of ['temperature', 'top_p', 'top_logprobs', 'logprobs', 'prompt_cache_retention']) {
      doc.deleteIn(['model', key]);
    }
  }
  return doc.toString();
}

export function readProfileModelRuntime(text: string): ProfileModelRuntime | null {
  const doc = modelDocument(text);
  const model = doc.getIn(['model', 'default']) || doc.getIn(['model', 'model']);
  if (typeof model !== 'string' || !model) return null;
  const provider = String(doc.getIn(['model', 'provider']) || 'custom');
  const baseUrl = doc.getIn(['model', 'base_url']);
  return { provider, model, ...(typeof baseUrl === 'string' ? { baseUrl } : {}),
    ...(provider === RESPONSES_PROVIDER ? { apiType: 'openai-responses' as const } : {}) };
}
