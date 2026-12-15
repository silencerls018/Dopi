type Zone = 'head' | 'left' | 'right'

// Coordinates are local CSS pixels in the stationary 98 × 98 pet button.
function zoneAt(x: number, y: number): Zone | null {
  const dx = x - 49, dy = y - 49
  if (Math.abs(dx) <= 39 && y >= 0 && y <= 49) return 'head'
  if (Math.abs(dx) >= 80 && Math.abs(dy) <= 80 && dx * dx + dy * dy <= 270 * 270) {
    return dx < 0 ? 'left' : 'right'
  }
  return null
}

/** Feed unpressed pointer moves only. Reset on interruption to discard a
 * partial gesture without bypassing an already triggered reaction's cooldown. */
export function createPetGestures() {
  let zone: Zone | null = null
  let firstAt = 0, lastAt = 0, firstY = 0
  let lo = 0, hi = 0, direction = 0, sweeps = 0
  let strokeAfter = -Infinity, beckonAfter = -Infinity

  function reset() {
    zone = null
  }

  function sample(x: number, y: number, at: number): 'stroke' | 'beckon' | null {
    const current = zoneAt(x, y)
    const head = current === 'head'
    if (!current || !Number.isFinite(at) || at < (head ? strokeAfter : beckonAfter)) {
      reset()
      return null
    }
    if (zone !== current || at < lastAt || at - lastAt > 500 || at - firstAt > 1800 ||
      Math.abs(y - firstY) > (head ? 18 : 32)) {
      zone = current
      firstAt = lastAt = at
      firstY = y
      lo = hi = x
      direction = sweeps = 0
      return null
    }
    lastAt = at

    // Only count a reversal once the cursor has travelled far enough from
    // the last extreme. Extra touchpad samples and small jitters cost no turns.
    const span = head ? 16 : 32
    lo = Math.min(lo, x)
    hi = Math.max(hi, x)
    if (direction !== 1 && x - lo >= span) direction = 1
    else if (direction !== -1 && hi - x >= span) direction = -1
    else return null
    lo = hi = x
    if (++sweeps < 4) return null
    reset()
    if (at - firstAt < 100) return null
    if (head) strokeAfter = at + 2600
    else beckonAfter = at + 4500
    return head ? 'stroke' : 'beckon'
  }
  return { sample, reset }
}
