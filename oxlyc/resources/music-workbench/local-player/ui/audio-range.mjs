// The local player and trim editor share the A → B → clear cycle.
// An unset B is distinct from an end point explicitly set at the file's end.
export function orderedAudioRange(a, b, minimum) {
  return Math.abs(a - b) >= minimum ? [Math.min(a, b), Math.max(a, b)] : null
}

export function nextAudioRange(start, end, time, minimum) {
  if (end != null) return [null, null]
  if (start == null) return [time, null]
  return orderedAudioRange(start, time, minimum) ?? [null, null]
}

export function isRangeDrag(originX, x) {
  return Math.abs(x - originX) >= 3
}
