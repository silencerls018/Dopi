const CANVAS_USAGE_RATIO = 0.85
const MIN_EDITOR_WIDTH = 480
const MIN_EDITOR_HEIGHT = 260
// Leave room for the full action labels and the reference rail on first open.
// User-resized editors keep the smaller bounds above.
const DEFAULT_EDITOR_WIDTH = 720
const DEFAULT_EDITOR_HEIGHT = 320
export const MIN_FONT_SCALE = 0.75
export const MAX_FONT_SCALE = 2
const FONT_SCALE_STEP = 0.1

export type ExpandedPromptReferenceDock = 'left' | 'bottom' | 'right' | 'top'
export const REFERENCE_DOCK_ORDER: readonly ExpandedPromptReferenceDock[] = ['left', 'bottom', 'right', 'top']
export type ExpandedPromptSize = { width: number; height: number }

export function nextExpandedPromptReferenceDock(current: ExpandedPromptReferenceDock): ExpandedPromptReferenceDock {
  return REFERENCE_DOCK_ORDER[(REFERENCE_DOCK_ORDER.indexOf(current) + 1) % REFERENCE_DOCK_ORDER.length]
}

export function nextExpandedPromptFontScale(current: number, wheelDeltaY: number): number {
  if (wheelDeltaY === 0) return current
  const next = current + (wheelDeltaY < 0 ? FONT_SCALE_STEP : -FONT_SCALE_STEP)
  return Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, Math.round(next * 100) / 100))
}

export function expandedPromptHorizontalWheelDelta(deltaX: number, deltaY: number): number {
  return Math.abs(deltaY) > Math.abs(deltaX) ? deltaY : 0
}

export function resizeExpandedPrompt(
  start: ExpandedPromptSize,
  deltaX: number,
  deltaY: number,
  canvasWidth: number,
  canvasHeight: number,
): ExpandedPromptSize {
  const maxWidth = Math.max(1, Math.floor(canvasWidth * CANVAS_USAGE_RATIO))
  const maxHeight = Math.max(1, Math.floor(canvasHeight * CANVAS_USAGE_RATIO))
  const minWidth = Math.min(MIN_EDITOR_WIDTH, maxWidth)
  const minHeight = Math.min(MIN_EDITOR_HEIGHT, maxHeight)
  return {
    width: Math.round(Math.min(maxWidth, Math.max(minWidth, start.width + deltaX))),
    height: Math.round(Math.min(maxHeight, Math.max(minHeight, start.height + deltaY))),
  }
}

/**
 * 根据提示词体量估算舒适编辑尺寸。尺寸只会随内容增长，并始终被画布宽高的 85% 截住。
 * 中文按单字符估算；换行会显式增加高度，英文长句则按可用宽度估算折行。
 */
export function expandedPromptSize(
  prompt: string,
  canvasWidth: number,
  canvasHeight: number,
): ExpandedPromptSize {
  const maxWidth = Math.max(1, Math.floor(canvasWidth * CANVAS_USAGE_RATIO))
  const maxHeight = Math.max(1, Math.floor(canvasHeight * CANVAS_USAGE_RATIO))
  const contentLength = Array.from(prompt).length
  // 长提示词不再被旧的 840px 隐形上限卡住；窗口尺寸与字号缩放保持独立。
  const width = Math.min(maxWidth, Math.max(DEFAULT_EDITOR_WIDTH, Math.round(MIN_EDITOR_WIDTH + Math.sqrt(contentLength) * 24)))
  const estimatedCharactersPerLine = Math.max(18, Math.floor((width - 56) / 14))
  const visualLines = Math.max(
    1,
    prompt.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / estimatedCharactersPerLine)), 0),
  )
  const height = Math.min(maxHeight, Math.max(DEFAULT_EDITOR_HEIGHT, 148 + visualLines * 27))
  return { width, height }
}
