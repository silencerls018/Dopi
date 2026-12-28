/** The live bridge carries plain data. Be conservative with other values, key order and
 * missing fields (including an explicit undefined). Never invoke a getter to compare it. */
export function sameCanvasValue(left: unknown, right: unknown, depth = 0): boolean {
  if (Object.is(left, right)) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  // Deep or cyclic third-party metadata should just miss the reuse path.
  if (depth >= 128) return false
  const prototype = Object.getPrototypeOf(left)
  if (prototype !== Object.getPrototypeOf(right)) return false
  const array = Array.isArray(left)
  if (array) {
    if (prototype !== Array.prototype || !Array.isArray(right) || left.length !== right.length) return false
  } else if (prototype !== Object.prototype && prototype !== null) return false

  const keys = Reflect.ownKeys(left)
  const incoming = Reflect.ownKeys(right)
  if (keys.length !== incoming.length) return false
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]
    if (typeof key !== 'string' || key !== incoming[index]) return false
    if (array && key === 'length') continue
    const a = Object.getOwnPropertyDescriptor(left, key)
    const b = Object.getOwnPropertyDescriptor(right, key)
    if (!a?.enumerable || !b?.enumerable || !('value' in a) || !('value' in b)) return false
    if (!sameCanvasValue(a.value, b.value, depth + 1)) return false
  }
  return true
}

/** IPC clones the whole graph. Reuse records only after normalization, which can change
 * other nodes' references and edges in response to a single edit. */
export function reuseCanvasRecords<T extends { id: string }>(
  previous: T[], normalized: T[], onInserted?: (record: T) => void,
): T[] {
  if (!previous.length) {
    if (onInserted) normalized.forEach(onInserted)
    return normalized.length ? normalized : previous
  }
  const byId = new Map(previous.map(record => [record.id, record]))
  let unchanged = previous.length === normalized.length
  const records = normalized.map((record, index) => {
    const old = byId.get(record.id)
    if (!old) onInserted?.(record)
    byId.delete(record.id)
    const value = old && sameCanvasValue(old, record) ? old : record
    if (value !== previous[index]) unchanged = false
    return value
  })
  return unchanged ? previous : records
}
