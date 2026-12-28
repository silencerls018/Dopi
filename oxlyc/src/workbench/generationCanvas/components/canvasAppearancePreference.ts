import React from 'react'
import { preference } from './canvasPreference'
import { LIGHT_SCENES } from './lightScenes/preferences'

export const CANVAS_BACKGROUND_STYLES = ['dots', 'grid', 'solid'] as const
export type CanvasBackgroundStyle = (typeof CANVAS_BACKGROUND_STYLES)[number]

export const CANVAS_BACKGROUND_COLORS = [
  'default', 'graphite', 'coolGray', 'warmGray', 'paperWhite', 'sand',
  'sage', 'mistGreen', 'jade', 'lagoon', 'mistBlue', 'inkBlue',
  'indigo', 'lightPurple', 'plum', 'lightPink', 'wine', 'terracotta',
] as const
export type CanvasBackgroundColor = (typeof CANVAS_BACKGROUND_COLORS)[number]
// Settings and the random-background action share every available effect.
export const CLASSIC_STARFIELD_STYLES = [
  'stars', 'space', 'nebula', 'wind', 'endTime', 'foliage', 'neonHarbor', 'daybreak', 'vesper', 'vesperCloud',
] as const
export const STARFIELD_STYLES = [...CLASSIC_STARFIELD_STYLES, ...LIGHT_SCENES] as const
export type StarfieldStyle = (typeof STARFIELD_STYLES)[number]

export type CanvasAppearance = {
  style: CanvasBackgroundStyle
  color: CanvasBackgroundColor
  starfield: boolean
  starfieldStyle: StarfieldStyle
}

export const DEFAULT_CANVAS_APPEARANCE: CanvasAppearance = {
  style: 'dots',
  color: 'default',
  starfield: false,
  starfieldStyle: 'stars',
}

export const CANVAS_BACKGROUND_COLOR_VALUES: Record<CanvasBackgroundColor, string> = {
  // 颜色名是语义；每个变量在 generationCanvas.css 中分别定义明、暗两套值。
  default: 'var(--generation-canvas-color-default)',
  warmGray: 'var(--generation-canvas-color-warm-gray)',
  coolGray: 'var(--generation-canvas-color-cool-gray)',
  paperWhite: 'var(--generation-canvas-color-paper-white)',
  mistGreen: 'var(--generation-canvas-color-mist-green)',
  mistBlue: 'var(--generation-canvas-color-mist-blue)',
  lightPurple: 'var(--generation-canvas-color-light-purple)',
  lightPink: 'var(--generation-canvas-color-light-pink)',
  sand: 'var(--generation-canvas-color-sand)',
  graphite: 'var(--generation-canvas-color-graphite)',
  sage: 'var(--generation-canvas-color-sage)',
  jade: 'var(--generation-canvas-color-jade)',
  lagoon: 'var(--generation-canvas-color-lagoon)',
  inkBlue: 'var(--generation-canvas-color-ink-blue)',
  indigo: 'var(--generation-canvas-color-indigo)',
  plum: 'var(--generation-canvas-color-plum)',
  wine: 'var(--generation-canvas-color-wine)',
  terracotta: 'var(--generation-canvas-color-terracotta)',
}

const STORAGE_KEY = 'oxlyc.canvas-appearance.v1'

export const vesperFlight = preference<boolean>('oxlyc.canvas-light.v1.vesperCloud.flight', false, raw => raw === 'true')

export const vesperCloudBrightness = preference<number>('oxlyc.canvas-light.v1.vesperCloud.brightness', 60, raw => {
  const value = Number(raw)
  if (!raw.trim() || !Number.isFinite(value)) return
  return Math.max(0, Math.min(100, Math.round(value)))
})

export function normalizeCanvasAppearance(input: unknown): CanvasAppearance {
  if (!input || typeof input !== 'object') return DEFAULT_CANVAS_APPEARANCE
  const raw = input as Record<string, unknown>
  return {
    style: CANVAS_BACKGROUND_STYLES.includes(raw.style as CanvasBackgroundStyle)
      ? (raw.style as CanvasBackgroundStyle)
      : DEFAULT_CANVAS_APPEARANCE.style,
    color: CANVAS_BACKGROUND_COLORS.includes(raw.color as CanvasBackgroundColor)
      ? (raw.color as CanvasBackgroundColor)
      : DEFAULT_CANVAS_APPEARANCE.color,
    starfield: raw.starfield === true,
    starfieldStyle: STARFIELD_STYLES.includes(raw.starfieldStyle as StarfieldStyle)
      ? raw.starfieldStyle as StarfieldStyle : 'stars',
  }
}

export function isStarfieldActive(appearance: CanvasAppearance, performanceMode: boolean): boolean {
  return appearance.starfield && !performanceMode
}

export function randomizeCanvasStarfield(appearance: CanvasAppearance, performanceMode: boolean, random = Math.random): CanvasAppearance {
  if (performanceMode) return appearance
  const choices = STARFIELD_STYLES.filter(style => !appearance.starfield || style !== appearance.starfieldStyle)
  return {
    ...appearance,
    starfield: true,
    starfieldStyle: choices[Math.floor(random() * choices.length)],
  }
}

export function setCanvasEndTimeBackground(appearance: CanvasAppearance, enabled: boolean, performanceMode: boolean): CanvasAppearance {
  if (performanceMode) return appearance
  return enabled
    ? { ...appearance, starfield: true, starfieldStyle: 'endTime' }
    : { ...appearance, starfield: false }
}

function readCanvasAppearance(): CanvasAppearance {
  if (typeof window === 'undefined') return DEFAULT_CANVAS_APPEARANCE
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    return saved ? normalizeCanvasAppearance(JSON.parse(saved)) : DEFAULT_CANVAS_APPEARANCE
  } catch {
    return DEFAULT_CANVAS_APPEARANCE
  }
}

export function useCanvasAppearancePreference(): [CanvasAppearance, (next: CanvasAppearance) => void] {
  const [appearance, setAppearance] = React.useState<CanvasAppearance>(readCanvasAppearance)
  const updateAppearance = React.useCallback((next: CanvasAppearance) => {
    const normalized = normalizeCanvasAppearance(next)
    setAppearance(normalized)
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized))
    } catch {
      // 隐私模式或存储不可用时仍保留本次会话设置。
    }
  }, [])
  return [appearance, updateAppearance]
}
