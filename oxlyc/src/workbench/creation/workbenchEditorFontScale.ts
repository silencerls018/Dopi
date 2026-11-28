export const WORKBENCH_EDITOR_FONT_SCALE_STORAGE_KEY = 'oxlyc.workbench-editor.font-scale.v1'
export const MIN_WORKBENCH_EDITOR_FONT_SCALE = 0.7
export const MAX_WORKBENCH_EDITOR_FONT_SCALE = 2
const WORKBENCH_EDITOR_FONT_SCALE_STEP = 0.1

export function nextWorkbenchEditorFontScale(current: number, wheelDeltaY: number): number {
  if (wheelDeltaY === 0) return current
  const next = current + (wheelDeltaY < 0 ? WORKBENCH_EDITOR_FONT_SCALE_STEP : -WORKBENCH_EDITOR_FONT_SCALE_STEP)
  return Math.min(MAX_WORKBENCH_EDITOR_FONT_SCALE, Math.max(MIN_WORKBENCH_EDITOR_FONT_SCALE, Math.round(next * 10) / 10))
}

export function readWorkbenchEditorFontScale(): number {
  if (typeof window === 'undefined') return 1
  try {
    const value = Number(window.localStorage.getItem(WORKBENCH_EDITOR_FONT_SCALE_STORAGE_KEY))
    return Number.isFinite(value) && value >= MIN_WORKBENCH_EDITOR_FONT_SCALE && value <= MAX_WORKBENCH_EDITOR_FONT_SCALE
      ? value
      : 1
  } catch {
    return 1
  }
}

export function saveWorkbenchEditorFontScale(value: number): void {
  try {
    window.localStorage.setItem(WORKBENCH_EDITOR_FONT_SCALE_STORAGE_KEY, String(value))
  } catch {
    // 本地存储不可用时仍保留当前会话内的字号。
  }
}
