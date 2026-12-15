// This is a learned motor skill across canvases, never a list of things held.
const key = 'oxlyc.canvas-pet.catch.v1'
const stages = ['first', 'balance', 'steady', 'steady', 'steady', 'cart'] as const
export type CatchPractice = typeof stages[number]

const cap = (value: number) => Math.min(stages.length, value)
let unsaved = 0
export function learnToCatch(): CatchPractice {
  let count = unsaved
  try {
    const saved = Number(window.localStorage.getItem(key))
    if (Number.isSafeInteger(saved) && saved > 0 && saved <= stages.length) count = Math.max(count, saved)
    if (saved !== stages.length) window.localStorage.setItem(key, String(cap(count + 1)))
    unsaved = 0
  } catch {
    unsaved = cap(count + 1)
  }
  return stages[count] ?? 'cart'
}
