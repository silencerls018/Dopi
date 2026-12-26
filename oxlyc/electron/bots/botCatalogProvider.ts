import crypto from 'node:crypto';
import type { RoleApiRuntime } from '../catalog/generalApiRuntime';

export const catalogProviderName = (vendor: string) => `oxlyc-bot-${crypto.createHash('sha256').update(vendor).digest('hex').slice(0, 16)}`;
export const botProviderKeyEnv = (name: string) => `OXLYC_BOT_${name.slice('oxlyc-bot-'.length).toUpperCase()}_API_KEY`;

/** Match Hermes' host policy on both initial load and a native model switch.
 * Third-party OpenAI-compatible endpoints keep their configured protocol. */
export function botTransport(runtime: Pick<RoleApiRuntime, 'baseUrl' | 'provider' | 'apiType'>) {
  if (runtime.provider === 'anthropic') return 'anthropic_messages';
  const host = URL.parse(runtime.baseUrl)?.hostname.toLowerCase().replace(/\.$/, '');
  return runtime.apiType === 'openai-responses' || host === 'api.openai.com' || host?.endsWith('.api.openai.com')
    ? 'codex_responses' : 'chat_completions';
}
