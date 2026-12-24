import { preference } from './canvasPreference'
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
export const CONNECTION_STYLES = [...FLORAL_STYLES, ...TECH_STYLES, 'plasmaFilm', 'stars', 'ribbon', 'aurora', 'weave', 'ink', 'classic'] as const
export type ConnectionStyle = typeof CONNECTION_STYLES[number]
export const FLOW_STYLES = ['off', 'stream', 'pulse', 'veil', 'fireflies', 'ripple', 'chime', 'prism', 'koi'] as const
export const FLOW_COLORS = ['white', 'match'] as const
export type FlowStyle = typeof FLOW_STYLES[number]
export type ArtFlow = Exclude<FlowStyle, 'off' | 'stream' | 'pulse'>
export function isArtFlow(style: FlowStyle): style is ArtFlow {
  return style !== 'off' && style !== 'stream' && style !== 'pulse'
}
export type FlowColor = typeof FLOW_COLORS[number]
export type ConnectionFlow = { style: Exclude<FlowStyle, 'off'>; color: FlowColor; speed: number }
export const connectionFlowRate = (speed: number) => .4 + .15 * speed

const color = preference<ConnectionHighlightColor>('oxlyc.connection-highlight-color.v1', 'default',
  raw => CONNECTION_HIGHLIGHT_COLORS.find(option => option.id === raw)?.id)
const speed = preference<number>('oxlyc.connection-highlight-speed.v1', 4,
  raw => raw.trim() && Number.isFinite(Number(raw)) ? Math.min(10, Math.max(1, Math.round(Number(raw)))) : undefined)
const stroke = preference<ConnectionStyle>('oxlyc.connection-style.v1', 'ribbon', raw => CONNECTION_STYLES.find(id => id === raw))
// Old film installations can still have an unrelated style underneath.
// Honor the old edition until the user picks a style in the unified list.
const legacyEdition = preference<'film' | 'cartoon'>('oxlyc.connection-edition.v1', 'cartoon',
  raw => raw === 'film' ? 'film' : undefined)
const interaction = preference<boolean>('oxlyc.connection-film-interaction.v1', true,
  raw => raw === 'false' ? false : raw === 'true' ? true : undefined)
export const { read: readFilmInteraction, set: setFilmInteraction, useValue: useFilmInteraction } = interaction
export const REVEAL_DELAYS = [0, 250, 500, 1000] as const
const delay = preference<number>('oxlyc.connection-reveal-delay.v1', 250, raw => REVEAL_DELAYS.find(ms => String(ms) === raw))
export const { read: readConnectionRevealDelay, set: setConnectionRevealDelay, useValue: useConnectionRevealDelay } = delay
const flow = preference<FlowStyle>('oxlyc.connection-flow-style.v1', 'stream', raw => FLOW_STYLES.find(id => id === raw))
const tint = preference<FlowColor>('oxlyc.connection-flow-color.v1', 'white', raw => FLOW_COLORS.find(id => id === raw))

export const { read: readConnectionHighlightColor, set: setConnectionHighlightColor, useValue: useConnectionHighlightColor } = color
export const { read: readConnectionHighlightSpeed, set: setConnectionHighlightSpeed, useValue: useConnectionHighlightSpeed } = speed
export const { read: readFlowStyle, set: setFlowStyle, useValue: useFlowStyle } = flow
export const { read: readFlowColor, set: setFlowColor, useValue: useFlowColor } = tint

export function readConnectionStyle(): ConnectionStyle {
  return legacyEdition.read() === 'film' ? 'plasmaFilm' : stroke.read()
}

export function useConnectionStyle(): ConnectionStyle {
  const style = stroke.useValue()
  return legacyEdition.useValue() === 'film' ? 'plasmaFilm' : style
}

export function setConnectionStyle(style: ConnectionStyle) {
  stroke.set(style)
  if (legacyEdition.read() === 'film') legacyEdition.set('cartoon')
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
