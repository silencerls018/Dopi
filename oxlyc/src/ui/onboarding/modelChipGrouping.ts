// Use a dynamic map so unknown or missing kinds never crash the settings panel.

export function isRetiredModelKind(kind: unknown): boolean {
  return kind === '3d' || kind === 'model3d'
}

export type ModelChipKind = 'text' | 'image' | 'video' | 'audio'

export const MODEL_CHIP_KIND_LABEL: Record<string, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  audio: '音频',
}

// 已知 kind 的展示顺序；不在表内的 kind 一律追加在后（不丢、不崩）。
const KIND_ORDER: string[] = ['text', 'image', 'video', 'audio']

export type ChipKindGroup<T> = { kind: string; label: string; models: T[] }

/** 按 kind 分桶并排序。缺失/空 kind 兜底为 text；未知 kind 保留原值、用原始字符串当标签。 */
export function groupModelsByKind<T extends { kind: string }>(models: T[]): ChipKindGroup<T>[] {
  const byKind = new Map<string, T[]>()
  for (const m of models) {
    if (isRetiredModelKind(m.kind)) continue
    const k = m.kind || 'text' // 兜底：绝不把模型丢进 undefined 桶（崩溃根因）
    const list = byKind.get(k)
    if (list) list.push(m)
    else byKind.set(k, [m])
  }
  const knownFirst = KIND_ORDER.filter((k) => byKind.has(k))
  const unknownTail = [...byKind.keys()].filter((k) => !KIND_ORDER.includes(k))
  return [...knownFirst, ...unknownTail].map((kind) => ({
    kind,
    label: MODEL_CHIP_KIND_LABEL[kind] ?? kind, // 未知 kind：原始字符串当标签，宁可丑也不崩
    models: byKind.get(kind)!,
  }))
}

/** 组内「已启用排前」的稳定排序（2026-07-17 用户要求：选中的模型自动往前排列）。
 *  稳定：两段各自保持原有（catalog seed）相对顺序，不打乱同段内熟悉的位置。 */
export function sortEnabledFirst<T extends { enabled: boolean }>(models: T[]): T[] {
  return [...models].sort((a, b) => Number(b.enabled) - Number(a.enabled))
}
