import { preference } from './canvasPreference'

// Canvas chrome is a personal preference, separate from both project data and backgrounds.
export const CANVAS_THEMES = ['classic', 'flow'] as const
export type CanvasTheme = typeof CANVAS_THEMES[number]
export const canvasTheme = preference<CanvasTheme>('oxlyc.canvas-theme.v1', 'classic',
  raw => CANVAS_THEMES.find(theme => theme === raw))
export const canvasThemeMotion = preference<boolean>('oxlyc.canvas-theme-motion.v1', true,
  raw => raw === 'true' ? true : raw === 'false' ? false : undefined)
