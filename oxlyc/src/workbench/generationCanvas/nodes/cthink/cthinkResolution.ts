import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'

function ratioOf(value: string): number {
  const match = value.match(/^(\d+)[*x](\d+)/i)
  return match ? Number(match[1]) / Number(match[2]) : 0
}

export const isUltrawideResolution = (value: string) => Math.abs(ratioOf(value) - 21 / 9) < 0.02

export function sortResolutionChoices(values: string[]): string[] {
  const rank = (value: string) => {
    if (/^origin(?:\||$)/i.test(value)) return 0
    const index = [16 / 9, 9 / 16, 21 / 9, 1, 4 / 3, 3 / 4].findIndex(
      (ratio) => Math.abs(ratioOf(value) - ratio) < 0.02,
    )
    return index < 0 ? 7 : index + 1
  }
  return [...new Set(values)].sort((left, right) => rank(left) - rank(right))
}

export function resolutionChoiceLabel(value: string): string {
  const [size, ratio = ''] = value.split('|')
  if (/^origin$/i.test(size)) return '原始比例 / Original'
  const match = size.match(/^(\d+)[*x](\d+)$/i)
  const width = Number(match?.[1] || 0)
  const height = Number(match?.[2] || 0)
  const numericRatio = width && height ? width / height : 0
  const common = [
    ['21:9', 21 / 9],
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
    ['1:1', 1],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
  ] as const
  const nearest = numericRatio
    ? [...common].sort((left, right) => Math.abs(left[1] - numericRatio) - Math.abs(right[1] - numericRatio))[0]
    : null
  const ratioLabel = ratio && ratio !== 'Original' ? ratio : nearest?.[0] || ''
  const orientation = width && height ? (width > height ? '横屏' : width < height ? '竖屏' : '方形') : ''
  return [ratioLabel, orientation, size].filter(Boolean).join(' · ')
}

export function resolutionChoicesForPreset(preset: SimpaiPreset | null): string[] {
  const resolution = preset?.resolution_config || {}
  const declared = Array.isArray(resolution.aspect_ratios) ? (resolution.aspect_ratios as unknown[]).map(String) : []
  const control =
    resolution.resolution_control && typeof resolution.resolution_control === 'object'
      ? (resolution.resolution_control as Record<string, unknown>)
      : {}
  if (control.interactive === false) return sortResolutionChoices(declared)
  const baseWidth = Number(control.base_width || 0)
  const baseHeight = Number(control.base_height || 0)
  if (!baseWidth || !baseHeight)
    return sortResolutionChoices(
      declared.some((value) => /^\d+[*x]\d+/i.test(value)) ? ['1680*720', ...declared] : declared,
    )
  const area = baseWidth * baseHeight
  const quantize = Math.max(8, Number(control.quantize || 16))
  const dims = (ratio: number) => {
    const width = Math.max(quantize, Math.round(Math.sqrt(area * ratio) / quantize) * quantize)
    const height = Math.max(quantize, Math.round(width / ratio / quantize) * quantize)
    return `${width}*${height}`
  }
  // 常用横竖屏尺寸固定且明确传给后端；后面继续保留 C-Think AI 为模型声明的原生尺寸。
  const presetDefault = String(resolution.default_aspect_ratio || '')
  return sortResolutionChoices([
    ...new Set(
      ['1680*720', '1280*720', '720*1280', dims(1), dims(4 / 3), dims(3 / 4), ...declared, presetDefault].filter(
        Boolean,
      ),
    ),
  ])
}

export function defaultResolutionValue(preset: SimpaiPreset | null, choices: string[]): string {
  const resolution = preset?.resolution_config || {}
  const declaredDefault = String(resolution.default_aspect_ratio || '')
  const control =
    resolution.resolution_control && typeof resolution.resolution_control === 'object'
      ? (resolution.resolution_control as Record<string, unknown>)
      : {}
  if (/keep_input/i.test(String(control.mode || ''))) {
    const original = choices.find((choice) => /^origin(?:\||$)/i.test(choice))
    if (original) return original
  }
  const wide = choices.find(isUltrawideResolution)
  if (control.interactive !== false && wide) return wide
  if (choices.includes(declaredDefault)) return declaredDefault
  return choices[0] || declaredDefault
}
