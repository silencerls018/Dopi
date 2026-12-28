export type AssistantDock = 'left' | 'right' | 'top' | 'bottom' | 'floating'
type Point = { x: number; y: number }
type LauncherPosition = 'left' | 'right' | 'bottom' | Point
export type AssistantPlacement = Point & { dock: AssistantDock; launcher: LauncherPosition; width?: number; height?: number; bottomHeight?: number }
export type Size = { width: number; height: number }
export type Frame = Size & Point

const sides = ['left', 'right', 'top', 'bottom'] as const
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n))
const storageKey = 'dopi.canvas.assistant-placement.v1'
export const defaultPlacement: AssistantPlacement = { dock: 'right', x: 1, y: 0, launcher: 'right' }

function readLauncher(saved: AssistantPlacement): LauncherPosition {
  const { launcher, dock } = saved
  if (launcher === 'left' || launcher === 'right' || launcher === 'bottom') return launcher
  if (launcher && Number.isFinite(launcher.x) && Number.isFinite(launcher.y)) {
    return { x: clamp(launcher.x, 1), y: clamp(launcher.y, 1) }
  }
  // Older layouts derived the button's position from the chat. Adopt that position once.
  if (dock === 'floating') return { x: clamp(saved.x, 1), y: clamp(saved.y, 1) }
  return dock === 'left' || dock === 'bottom' ? dock : 'right'
}

// Fractions of the button's available travel keep it fully visible after a resize.
export function moveLauncher(area: Size, frame: Frame, dx: number, dy: number): Point {
  return {
    x: clamp((frame.x + dx) / Math.max(1, area.width - frame.width), 1),
    y: clamp((frame.y + dy) / Math.max(1, area.height - frame.height), 1),
  }
}

export function readPlacement(): AssistantPlacement {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (saved && [...sides, 'floating'].includes(saved.dock) && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      return { dock: saved.dock, x: clamp(saved.x, 1), y: clamp(saved.y, 1), launcher: readLauncher(saved),
        width: Number.isFinite(saved.width) && saved.width >= 300 && saved.width <= 600 ? saved.width : undefined,
        height: Number.isFinite(saved.height) && saved.height > 0 ? saved.height : undefined,
        bottomHeight: Number.isFinite(saved.bottomHeight) && saved.bottomHeight > 0 ? saved.bottomHeight : undefined }
    }
  } catch { /* A workspace can run without local storage. */ }
  return defaultPlacement
}

export function savePlacement(value: AssistantPlacement) {
  try { localStorage.setItem(storageKey, JSON.stringify(value)) } catch { /* Keep the current session layout. */ }
}

export function assistantFrame(placement: AssistantPlacement, area: Size, preferredWidth: number): Frame {
  const { width, height } = area
  switch (placement.dock) {
    case 'left':
    case 'right': {
      const w = Math.min(width, preferredWidth, Math.max(Math.min(280, width * 0.55), width - 560))
      return { x: placement.dock === 'left' ? 0 : width - w, y: 0, width: w, height }
    }
    case 'top':
    case 'bottom': {
      const defaultHeight = width >= 720 ? Math.min(380, height * 0.36) : height * 0.48
      const preferredHeight = placement.dock === 'bottom' ? placement.bottomHeight : placement.height
      const h = Math.min(height - Math.min(200, height * 0.40), Math.max(270, preferredHeight ?? defaultHeight))
      return { x: 0, y: placement.dock === 'top' ? 0 : height - h, width, height: h }
    }
    case 'floating': {
      const w = Math.min(width, preferredWidth)
      const h = Math.min(height, Math.max(270, placement.height ?? Math.min(540, height * 0.78)))
      return { x: (width - w) * placement.x, y: (height - h) * placement.y, width: w, height: h }
    }
  }
}

export function dropPlacement(current: AssistantPlacement, area: Size, width: number, pointer: { x: number; y: number }, grab: { fractionX: number; offsetY: number }): AssistantPlacement {
  const x = clamp(pointer.x, area.width), y = clamp(pointer.y, area.height)
  const gaps = { left: x, right: area.width - x, top: y, bottom: area.height - y }
  const nearest = sides.reduce((a, b) => gaps[a] <= gaps[b] ? a : b)
  if (gaps[nearest] <= Math.min(48, area.width * 0.12, area.height * 0.12)) return { ...current, dock: nearest }
  const floating = assistantFrame({ ...current, dock: 'floating' }, area, width)
  return { ...current, dock: 'floating',
    x: clamp((x - floating.width * grab.fractionX) / Math.max(1, area.width - floating.width), 1),
    y: clamp((y - grab.offsetY) / Math.max(1, area.height - floating.height), 1) }
}

// Choose a contiguous area for the expanded editor without moving a floating chat if it fits.
export function alongsidePrompt(placement: AssistantPlacement, area: Size, width: number) {
  const frame = assistantFrame(placement, area, width)
  const space = (f: Frame): Record<typeof sides[number], Frame> => ({
    left: { x: f.x + f.width, y: 0, width: area.width - f.x - f.width, height: area.height },
    right: { x: 0, y: 0, width: f.x, height: area.height },
    top: { x: 0, y: f.y + f.height, width: area.width, height: area.height - f.y - f.height },
    bottom: { x: 0, y: 0, width: area.width, height: f.y },
  })
  const score = (f: Frame) => Math.min(1, f.width / 440, f.height / 240)
  const spaces = Object.values(space(frame)).sort((a, b) => score(b) - score(a) || b.width * b.height - a.width * a.height)
  if (score(spaces[0]) >= 1) return { chat: frame, editor: spaces[0] }
  // On a small screen share an edge while both editors are open. Keep the saved floating position.
  const options = sides.map(dock => {
    const chat = assistantFrame({ ...placement, dock }, area, width)
    return { chat, editor: space(chat)[dock], distance: Math.hypot(chat.x + chat.width / 2 - frame.x - frame.width / 2, chat.y + chat.height / 2 - frame.y - frame.height / 2) }
  }).sort((a, b) => score(b.editor) - score(a.editor) || a.distance - b.distance)
  return options[0]
}
