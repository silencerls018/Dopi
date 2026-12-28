import type { NativeCanvasModel } from '../../shared/nativeCanvas';

export type NativeReasoning = Pick<NativeCanvasModel, 'reasoningEfforts' | 'defaultReasoningEffort'>;
export function reasoningLevels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels = [...new Set(value.filter((level): level is string => typeof level === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(level)))];
  return levels.length ? levels : undefined;
}

/** Never synthesize a default for clients that can manage their own effort. */
export function nativeReasoning(value: unknown, providerDefault?: unknown): NativeReasoning {
  const levels = reasoningLevels(value);
  if (!levels) return {};
  const selected = typeof providerDefault === 'string' && levels.includes(providerDefault) ? providerDefault : undefined;
  return { reasoningEfforts: levels, ...(selected ? { defaultReasoningEffort: selected } : {}) };
}

export function assertNativeReasoning(model: Pick<NativeCanvasModel, 'name' | 'reasoningEfforts'>, effort: string): void {
  if (!model.reasoningEfforts?.length) throw new Error(`无法确认 ${model.name} 的推理强度，请刷新模型列表后重试`);
  if (!model.reasoningEfforts.includes(effort)) throw new Error(`${model.name} 不支持推理强度 ${effort}，请重新选择`);
}
