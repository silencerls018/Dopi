import React from 'react'
import { dopiCursorArtwork } from './dopiCursorArtwork'
import { candyCursors } from './cursorArt/candy'
import { cyberCursors } from './cursorArt/cyber'
import { inkCursors } from './cursorArt/ink'
import { retroCursors } from './cursorArt/retro'

function previewUrl(artwork: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" stroke-linejoin="round" stroke-linecap="round">${artwork}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

// The system tile is illustrative. On the canvas the OS provides the actual pointer.
const systemPreview = previewUrl('<path d="M7 3 25 19H17L21 27 17 29 13 21 7 27Z" fill="white" stroke="#1c1c24" stroke-width="1.7"/>')

const collections = [
  { id: 'classic', drawings: dopiCursorArtwork },
  { id: 'cyber', drawings: cyberCursors },
  { id: 'candy', drawings: candyCursors },
  { id: 'retro', drawings: retroCursors },
  { id: 'ink', drawings: inkCursors },
] as const

export const CANVAS_CURSOR_PRESETS = [
  { id: 'system', collection: 'classic', preview: systemPreview, css: 'default' },
  ...collections.flatMap(({ id: collection, drawings }) =>
    drawings.map(({ id, artwork, hotspot: [x, y] }) => {
      const preview = previewUrl(artwork)
      return { id, collection, preview, css: `url("${preview}") ${x} ${y}, default` }
    }),
  ),
] as const

export type CanvasCursorPreset = typeof CANVAS_CURSOR_PRESETS[number]
export type CanvasCursorPresetId = CanvasCursorPreset['id'] | 'custom'

const presetsById = new Map<string, CanvasCursorPreset>(CANVAS_CURSOR_PRESETS.map(option => [option.id, option]))

export const CANVAS_CURSOR_COLLECTIONS = collections.map(({ id, drawings }) => ({
  id,
  cover: presetsById.get(drawings[0].id)?.preview,
  presets: CANVAS_CURSOR_PRESETS.filter(preset => preset.collection === id),
}))

const PRESET_KEY = 'oxlyc.canvas-cursor-preset.v1'
const CUSTOM_KEY = 'oxlyc.canvas-cursor-custom.v1'
const listeners = new Set<() => void>()

export function readCanvasCursorPreference(): CanvasCursorPresetId {
  if (typeof window === 'undefined') return 'system'
  try {
    const selected = window.localStorage.getItem(PRESET_KEY)
    if (selected === 'custom') return readCustomCanvasCursor() ? 'custom' : 'system'
    // Ignore the old library's hidden list. Retired IDs fall back without rewriting user data.
    return presetsById.get(selected ?? '')?.id ?? 'system'
  } catch {
    return 'system'
  }
}

export function readCustomCanvasCursor(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const value = window.localStorage.getItem(CUSTOM_KEY)
    return value?.startsWith('data:image/png;base64,') ? value : null
  } catch {
    return null
  }
}

export function setCanvasCursorPreference(preset: CanvasCursorPresetId): void {
  try {
    window.localStorage.setItem(PRESET_KEY, preset)
  } catch {
    // Privacy mode can deny storage; listeners still update any mounted views.
  }
  listeners.forEach((listener) => listener())
}

export function setCustomCanvasCursor(dataUrl: string): void {
  if (!dataUrl.startsWith('data:image/png;base64,')) return
  try {
    window.localStorage.setItem(CUSTOM_KEY, dataUrl)
    window.localStorage.setItem(PRESET_KEY, 'custom')
  } catch {
    return
  }
  listeners.forEach((listener) => listener())
}

export function removeCustomCanvasCursor(): void {
  try {
    window.localStorage.removeItem(CUSTOM_KEY)
    if (window.localStorage.getItem(PRESET_KEY) === 'custom') window.localStorage.setItem(PRESET_KEY, 'system')
  } catch {
    // Keep the in-memory notification behavior consistent if storage is unavailable.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCanvasCursorPreference(): CanvasCursorPresetId {
  return React.useSyncExternalStore(subscribe, readCanvasCursorPreference, () => 'system' as const)
}

// Replacing an uploaded image changes the data without changing the 'custom' ID.
export function useCustomCanvasCursor(enabled = true): string | null {
  return React.useSyncExternalStore(subscribe, enabled ? readCustomCanvasCursor : () => null, () => null)
}

export function resolveCanvasCursorCss(preset: string, custom?: string | null): string {
  if (preset === 'custom') {
    const image = custom === undefined ? readCustomCanvasCursor() : custom
    return image ? `url("${image}") 4 4, default` : 'default'
  }
  return presetsById.get(preset)?.css ?? 'default'
}

export function resolveCanvasCursorSet(preset: string, custom?: string | null) {
  return {
    default: resolveCanvasCursorCss(preset, custom),
    pointer: 'pointer',
    text: 'text',
    grab: 'grab',
    grabbing: 'grabbing',
    move: 'move',
    crosshair: 'crosshair',
    notAllowed: 'not-allowed',
    wait: 'wait',
    resizeHorizontal: 'ew-resize',
    resizeVertical: 'ns-resize',
    resizeDiagonalA: 'nwse-resize',
    resizeDiagonalB: 'nesw-resize',
    zoomIn: 'zoom-in',
    zoomOut: 'zoom-out',
  }
}
