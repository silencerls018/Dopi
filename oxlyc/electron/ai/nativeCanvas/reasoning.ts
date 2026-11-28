import type { NativeCanvasModel } from '../../shared/nativeCanvas';

export type NativeReasoning = Pick<NativeCanvasModel, 'reasoningEfforts' | 'defaultReasoningEffort'>;
// Official WorkBuddy EFFORT_ORDER, with Codex's explicit non-reasoning level prepended.
const ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export function reasoningLevels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels = [...new Set(value.filter((level): level is string => typeof level === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(level)))];
  return levels.length ? levels : undefined;
}

/** Preserve the canvas's historical medium intent, resolving it to a declared level.
 * This is a canvas default, not a claim about the provider's independently configured default. */
export function nativeReasoning(value: unknown, providerDefault?: unknown): NativeReasoning {
  const levels = reasoningLevels(value);
  if (!levels) return {};
  let selected: string | undefined;
  if (levels.length === 1) selected = levels[0];
  else if (levels.includes('medium')) selected = 'medium';
  else if (levels.every(level => ORDER.includes(level))) {
    const sorted = [...levels].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    selected = sorted.filter(level => ORDER.indexOf(level) <= ORDER.indexOf('medium')).at(-1) || sorted[0];
  } else if (typeof providerDefault === 'string' && levels.includes(providerDefault)) selected = providerDefault;
  return { reasoningEfforts: levels, ...(selected ? { defaultReasoningEffort: selected } : {}) };
}

export function assertNativeReasoning(model: Pick<NativeCanvasModel, 'name' | 'reasoningEfforts'>, effort: string): void {
  if (!model.reasoningEfforts?.length) throw new Error(`无法确认 ${model.name} 的推理强度，请刷新模型列表后重试`);
  if (!model.reasoningEfforts.includes(effort)) throw new Error(`${model.name} 不支持推理强度 ${effort}，请重新选择`);
}
