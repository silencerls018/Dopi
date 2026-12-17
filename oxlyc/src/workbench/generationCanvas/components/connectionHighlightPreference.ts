import { useSyncExternalStore } from 'react'
import { FLORAL_STYLES, TECH_STYLES } from './connectionThemes'

// Preserve the stored ids. The first tone keeps the outline off, independently
// of the moving light on a visible connection.
export const CONNECTION_HIGHLIGHT_COLORS = [
  { id: 'default', value: 'light-dark(#637089, #b7c2d6)' },
  { id: 'moonstone', value: 'light-dark(#397a9e, #a5d9f4)' },
  { id: 'iris', value: 'light-dark(#535fbc, #aab6ff)' },
  { id: 'smokyAmethyst', value: 'light-dark(#8659ac, #cfb6f2)' },
  { id: 'roseQuartz', value: 'light-dark(#b45975, #efacbe)' },
  { id: 'champagne', value: 'light-dark(#996522, #ebcc98)' },
  { id: 'sageMist', value: 'light-dark(#527d56, #b7d7b0)' },
  { id: 'auroraTeal', value: 'light-dark(#217e79, #87dace)' },
] as const
export type ConnectionHighlightColor = (typeof CONNECTION_HIGHLIGHT_COLORS)[number]['id']
// The stroke remains visible even when animated light is turned off.
export const CONNECTION_STYLES = [...FLORAL_STYLES, ...TECH_STYLES, 'stars', 'ribbon', 'aurora', 'weave', 'ink', 'classic'] as const
type CartoonStyle = typeof CONNECTION_STYLES[number]
export type ConnectionStyle = CartoonStyle | 'plasmaFilm'
type ConnectionEdition = 'cartoon' | 'film'
export const FLOW_STYLES = ['off', 'stream', 'pulse'] as const
export const FLOW_COLORS = ['white', 'match'] as const
export type FlowStyle = typeof FLOW_STYLES[number]
export type FlowColor = typeof FLOW_COLORS[number]
export type ConnectionFlow = { style: Exclude<FlowStyle, 'off'>; color: FlowColor; speed: number }
export const connectionFlowRate = (speed: number) => .4 + .15 * speed

function preference<T extends string | number | boolean>(key: string, fallback: T, parse: (raw: string) => T | undefined) {
  const listeners = new Set<() => void>()
  let sessionValue: T | undefined
  function read() {
    if (sessionValue !== undefined) return sessionValue
    if (typeof window === 'undefined') return fallback
    try {
      const value = window.localStorage.getItem(key)
      return value === null ? fallback : parse(value) ?? fallback
    } catch { return fallback }
  }
  function set(value: T) {
    const next = parse(String(value)) ?? fallback
    try {
      window.localStorage.setItem(key, String(next))
      sessionValue = undefined
    } catch { sessionValue = next }
    listeners.forEach(listener => listener())
  }
  function subscribe(listener: () => void) {
    const sync = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return
      sessionValue = undefined
      listener()
    }
    window.addEventListener('storage', sync)
    listeners.add(listener)
    return () => { listeners.delete(listener); window.removeEventListener('storage', sync) }
  }
  return { read, set, useValue: () => useSyncExternalStore(subscribe, read, () => fallback) }
}

const color = preference<ConnectionHighlightColor>('oxlyc.connection-highlight-color.v1', 'default',
  raw => CONNECTION_HIGHLIGHT_COLORS.find(option => option.id === raw)?.id)
const speed = preference<number>('oxlyc.connection-highlight-speed.v1', 4,
  raw => raw.trim() && Number.isFinite(Number(raw)) ? Math.min(10, Math.max(1, Math.round(Number(raw)))) : undefined)
// Keep the original style key readable by older installations. Switching
// editions never overwrites the user's last cartoon style or its effects.
const stroke = preference<CartoonStyle>('oxlyc.connection-style.v1', 'ribbon', raw => CONNECTION_STYLES.find(id => id === raw))
const edition = preference<ConnectionEdition>('oxlyc.connection-edition.v1', 'cartoon',
  raw => raw === 'film' || raw === 'cartoon' ? raw : undefined)
const interaction = preference<boolean>('oxlyc.connection-film-interaction.v1', true,
  raw => raw === 'false' ? false : raw === 'true' ? true : undefined)
export const REVEAL_DELAYS = [0, 250, 500, 1000] as const
const delay = preference<number>('oxlyc.connection-reveal-delay.v1', 250, raw => REVEAL_DELAYS.find(ms => String(ms) === raw))
export const { read: readConnectionRevealDelay, set: setConnectionRevealDelay, useValue: useConnectionRevealDelay } = delay
const flow = preference<FlowStyle>('oxlyc.connection-flow-style.v1', 'stream', raw => FLOW_STYLES.find(id => id === raw))
const tint = preference<FlowColor>('oxlyc.connection-flow-color.v1', 'white', raw => FLOW_COLORS.find(id => id === raw))

export const { read: readConnectionHighlightColor, set: setConnectionHighlightColor, useValue: useConnectionHighlightColor } = color
export const { read: readConnectionHighlightSpeed, set: setConnectionHighlightSpeed, useValue: useConnectionHighlightSpeed } = speed
export const { set: setConnectionEdition } = edition
export const { read: readFilmInteraction, set: setFilmInteraction, useValue: useFilmInteraction } = interaction
export const { read: readFlowStyle, set: setFlowStyle, useValue: useFlowStyle } = flow
export const { read: readFlowColor, set: setFlowColor, useValue: useFlowColor } = tint

export function readConnectionStyle(): ConnectionStyle {
  return edition.read() === 'film' ? 'plasmaFilm' : stroke.read()
}

export function useConnectionStyle(): ConnectionStyle {
  const cartoon = stroke.useValue()
  return edition.useValue() === 'film' ? 'plasmaFilm' : cartoon
}

export function setConnectionStyle(style: ConnectionStyle) {
  if (style === 'plasmaFilm') return edition.set('film')
  stroke.set(style)
  if (edition.read() !== 'cartoon') edition.set('cartoon')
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
