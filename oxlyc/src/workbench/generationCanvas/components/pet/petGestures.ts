type Zone = 'head' | 'left' | 'right'

// Screen coordinates increase downwards, so positive angles turn clockwise.
// Accumulate signed travel to cancel backtracking, including across ±π.
export function createPetCircle() {
  let previous = 0, started = 0, last = 0, turn = 0, points = 0, cooldown = 0
  function reset() { points = turn = 0 }
  function sample(x: number, y: number, time: number) {
    const r2 = x * x + y * y
    if (!Number.isFinite(time) || time < cooldown || r2 < 24 ** 2 || r2 > 82 ** 2) { reset(); return }
    const angle = Math.atan2(y, x)
    let step = angle - previous
    if (Math.abs(step) > Math.PI) step -= Math.sign(step) * Math.PI * 2
    if (time - last > 350 || time < last || time - started > 2300 || Math.abs(step) > 1.25) reset()
    if (!points) started = time
    else turn += step
    previous = angle
    last = time
    if (++points < 12 || time - started < 220 || Math.abs(turn) < 1.9 * Math.PI) return
    const direction = turn > 0 ? 'clockwise' : 'counterclockwise'
    cooldown = time + 4000
    reset()
    return direction
  }
  return { sample, reset }
}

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
