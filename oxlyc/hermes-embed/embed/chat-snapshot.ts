type WireMessage = Record<string, unknown>

function messageIdentity(message: WireMessage): string | undefined {
  if (typeof message.row_id === 'number' && Number.isSafeInteger(message.row_id) && message.row_id > 0) {
    return `row:${message.role}:${message.row_id}`
  }
  if (message.role === 'tool' && typeof message.tool_call_id === 'string' && message.tool_call_id) {
    return `tool:${message.tool_call_id}`
  }
}

/** A warm resume can append an old in-memory tail after the persisted display
 * transcript: the backend matches empty assistant text rather than row/tool IDs.
 * Keep each durable identity at its first position. Preserve the display payload
 * and fill missing live fields without letting an older tail undo a result. */
export function reconcileChatSnapshot<T extends WireMessage>(messages: T[]): T[] {
  const seen = new Map<string, number>()
  const next: T[] = []
  let changed = false
  for (const message of messages) {
    const identity = messageIdentity(message)
    const index = identity ? seen.get(identity) : undefined
    if (index === undefined) {
      if (identity) seen.set(identity, next.length)
      next.push(message)
      continue
    }
    changed = true
    const existing = next[index]
    const merged = { ...message, ...existing }
    // A live suffix can extend an already-persisted assistant row. Never replace
    // its display text with an older/shorter or unrelated duplicate.
    if (typeof existing.text === 'string' && typeof message.text === 'string'
      && message.text.startsWith(existing.text) && message.text.length > existing.text.length) {
      next[index] = { ...merged, text: message.text }
    } else {
      next[index] = merged
    }
  }
  return changed ? next : messages
}
