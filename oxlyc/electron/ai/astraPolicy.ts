import type { AiSdkProviderKind } from '../catalog/types';

export const ASTRA_MODEL = 'gpt-6-astra';
export const ASTRA_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AstraEffort = typeof ASTRA_EFFORTS[number];
export class AstraConfigurationError extends Error {}

export function isAstraModel(model: string): boolean {
  return /^(?:openai\/)?gpt-6-astra$/i.test(model.trim());
}

// A versioned Astra behind a third-party relay can have a different protocol.
// Use the native Responses policy on OpenAI's endpoint or explicit Responses
// connections, without rewriting a user's Chat Completions relay.
export function isVersionedAstra(model: string): boolean {
  return /^(?:openai\/)?gpt-6\.\d+-astra$/i.test(model.trim());
}

/** Preserve unrelated models and providers. Astra's agent path requires Responses. */
export function modelProviderKind(kind: AiSdkProviderKind, model: string): AiSdkProviderKind {
  if (!isAstraModel(model)) return kind;
  if (kind === 'anthropic') throw new AstraConfigurationError('GPT-6 Astra 需要 Responses 接口，请选择 OpenAI Responses。');
  return 'openai-responses';
}

export function astraEffort(value: unknown): AstraEffort {
  if (value === undefined || value === null || value === '' || value === 'none' || value === 'minimal') return 'low';
  if (value === 'ultra') return 'max';
  if (ASTRA_EFFORTS.includes(value as AstraEffort)) return value as AstraEffort;
  throw new Error(`GPT-6 Astra 不支持推理档位：${String(value)}`);
}

/** Apply after SDK serialization, including retries, without altering caller data. */
export function astraRequestBody(body: Record<string, unknown>): Record<string, unknown> {
  const next = { ...body };
  for (const key of ['temperature', 'top_p', 'top_logprobs', 'logprobs']) delete next[key];
  if (Array.isArray(next.include)) next.include = next.include.filter(value => value !== 'message.output_text.logprobs');
  const responses = 'input' in next;
  if (responses) {
    const reasoning = next.reasoning && typeof next.reasoning === 'object' ? next.reasoning as Record<string, unknown> : {};
    next.reasoning = { ...reasoning, effort: astraEffort(reasoning.effort ?? next.reasoning_effort) };
    delete next.reasoning_effort;
    if (next.store === undefined) next.store = false;
    if (next.prompt_cache_retention !== undefined) {
      next.prompt_cache_options = { ...(next.prompt_cache_options as Record<string, unknown> || {}), ttl: '30m' };
    }
  } else {
    next.reasoning_effort = astraEffort(next.reasoning_effort);
  }
  delete next.prompt_cache_retention;
  return next;
}
