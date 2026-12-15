import React from 'react'

export const CONNECTION_HIGHLIGHT_COLORS = [
  { id: 'default', value: 'var(--oxlyc-ink-30)' },
  { id: 'moonstone', value: 'light-dark(#2481bc, #7acbff)' },
  { id: 'iris', value: 'light-dark(#5664ce, #99a3ff)' },
  { id: 'smokyAmethyst', value: 'light-dark(#9652ba, #d1a1fa)' },
  { id: 'roseQuartz', value: 'light-dark(#c95178, #ff99b2)' },
  { id: 'champagne', value: 'light-dark(#b57320, #ffc978)' },
  { id: 'sageMist', value: 'light-dark(#408655, #95d8a2)' },
  { id: 'auroraTeal', value: 'light-dark(#178980, #61dfca)' },
] as const

export type ConnectionHighlightColor = (typeof CONNECTION_HIGHLIGHT_COLORS)[number]['id']

const DEFAULT_COLOR: ConnectionHighlightColor = 'default'
const STORAGE_KEY = 'oxlyc.connection-highlight-color.v1'
const SPEED_KEY = 'oxlyc.connection-highlight-speed.v1'
const DEFAULT_SPEED = 4
const listeners = new Set<() => void>()

function normalizeColor(value: unknown): ConnectionHighlightColor {
  return CONNECTION_HIGHLIGHT_COLORS.some((option) => option.id === value)
    ? value as ConnectionHighlightColor
    : DEFAULT_COLOR
}

export function readConnectionHighlightColor(): ConnectionHighlightColor {
  if (typeof window === 'undefined') return DEFAULT_COLOR
  try {
    return normalizeColor(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return DEFAULT_COLOR
  }
}

export function setConnectionHighlightColor(color: ConnectionHighlightColor): void {
  const normalized = normalizeColor(color)
  try {
    window.localStorage.setItem(STORAGE_KEY, normalized)
  } catch {
    // Storage can be unavailable in privacy mode; live listeners still receive the change.
  }
  listeners.forEach((listener) => listener())
}

export function readConnectionHighlightSpeed(): number {
  if (typeof window === 'undefined') return DEFAULT_SPEED
  try {
    const stored = window.localStorage.getItem(SPEED_KEY)
    if (stored === null) return DEFAULT_SPEED
    const value = Number(stored)
    return Number.isFinite(value) ? Math.min(10, Math.max(1, Math.round(value))) : DEFAULT_SPEED
  } catch {
    return DEFAULT_SPEED
  }
}

export function setConnectionHighlightSpeed(speed: number): void {
  const normalized = Math.min(10, Math.max(1, Math.round(speed)))
  try {
    window.localStorage.setItem(SPEED_KEY, String(normalized))
  } catch {
    // Storage can be unavailable in privacy mode; live listeners still receive the change.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useConnectionHighlightColor(): ConnectionHighlightColor {
  return React.useSyncExternalStore(subscribe, readConnectionHighlightColor, () => DEFAULT_COLOR)
}

export function useConnectionHighlightSpeed(): number {
  return React.useSyncExternalStore(subscribe, readConnectionHighlightSpeed, () => DEFAULT_SPEED)
}

export function connectionHighlightDurationSeconds(speed: number): number {
  return 25 - Math.min(10, Math.max(1, Math.round(speed))) * 2
}

export function connectionHighlightColorValue(color: ConnectionHighlightColor, linkFocus = false): string {
  // Link-only focus needs visible contrast even if animated outlines are off.
  const effective = linkFocus && color === 'default' ? 'auroraTeal' : color
  return CONNECTION_HIGHLIGHT_COLORS.find((option) => option.id === effective)?.value
    ?? CONNECTION_HIGHLIGHT_COLORS[0].value
}

export function connectionHighlightEnabled(color: ConnectionHighlightColor): boolean {
  return color !== 'default'
}
