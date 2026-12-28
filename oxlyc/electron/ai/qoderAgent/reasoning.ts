import type { ModelInfo } from '@qoder-ai/qoder-agent-sdk';
import { reasoningLevels } from '../nativeCanvas/reasoning';

/** SDK model IDs are authoritative. Older account preferences store display names. */
export function selectQoderModel(models: ModelInfo[], id?: string): ModelInfo {
  // The legacy account picker saved "Auto" before the SDK exposed the canonical "auto" ID.
  const exact = id ? models.find(model => model.value === id)
    ?? (id === 'Auto' ? models.find(model => model.value === 'auto') : undefined) : undefined;
  const matches = exact ? [exact] : models.filter(model => id ? model.displayName === id : model.isDefault);
  const selected = matches.length === 1 ? matches[0] : undefined;
  if (!selected?.value || selected.isEnabled === false) throw new Error('所选 Qoder 模型已不可用，请刷新模型目录');
  return selected;
}

/** Only the model catalog declares effort levels. CLI --help describes the transport. */
export function qoderReasoningEfforts(model: ModelInfo): string[] {
  if (model.isEnabled === false || model.isReasoning === false) return [];
  const enabled = model.efforts?.length ? model.efforts : Object.keys(model.thinking_config?.enabled?.efforts || {});
  const levels = reasoningLevels(enabled) ?? [];
  // An optional off switch alone is not a fixed "thinking off" model default.
  if (levels.length && (model.supportsDisabled ?? !!model.thinking_config?.disabled) && !levels.includes('none')) levels.unshift('none');
  const order = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (levels.every(level => order.includes(level))) levels.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return levels;
}

/** Keep legacy display-name settings readable, without ambiguous or colliding names. */
export function qoderAccountModels(models: ModelInfo[]) {
  const ids = new Set(models.map(model => model.value));
  const labels = new Map<string, number>();
  for (const model of models) labels.set(model.displayName, (labels.get(model.displayName) ?? 0) + 1);
  return models.filter(model => model.isEnabled !== false && model.value).map(model => {
    const label = model.displayName;
    const name = label && !ids.has(label) && labels.get(label) === 1 ? label : model.value;
    return { name, reasoningEfforts: qoderReasoningEfforts(model) };
  });
}
