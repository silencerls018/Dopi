import type { DialogBox } from './petDialogSize'

// Reserve a clear lane for the tickets. Prefer a lane containing the actor,
// but never put the buttons or the prompt on top of the open composer.
export function choiceSpace(width: number, height: number, x: number, y: number, chat?: DialogBox, minWidth = 210) {
  if (!chat) return { x: 0, y: 0, width, height }
  const right = chat.x + chat.width, bottom = chat.y + chat.height
  const spaces = [
    { x: 0, y: 0, width: chat.x, height },
    { x: right, y: 0, width: width - right, height },
    { x: 0, y: 0, width, height: chat.y },
    { x: 0, y: bottom, width, height: height - bottom },
  ].filter(r => r.width >= minWidth && r.height >= 164)
  const cost = (r: DialogBox) => {
    const dx = Math.max(0, r.x - x, x - r.x - r.width)
    const dy = Math.max(0, r.y - y, y - r.y - r.height)
    return Math.hypot(dx, dy) + Math.max(0, 322 - r.width) + Math.max(0, 320 - r.height)
  }
  return spaces.sort((a, b) => cost(a) - cost(b))[0]
}
