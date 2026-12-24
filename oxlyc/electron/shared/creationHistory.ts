// Reserved application identity. Custom crew IDs cannot contain a colon.
export const CREATION_HISTORY_ID = 'dopi:creation'

const statuses = ['pending', 'streaming', 'done', 'cancelled', 'error'] as const
const kinds = ['chat', 'polish', 'dialogue', 'continue', 'review', 'canvas'] as const
const actions = ['proposed', 'applied', 'undone', 'declined', 'expired'] as const

/** The old workbench's 'action' contains executable payloads. Keep this field distinct. */
export type CreationHistoryRecord = {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt?: number
  status?: typeof statuses[number]
  kind?: typeof kinds[number]
  label?: string
  creationAction?: typeof actions[number]
}

function redactCredentials(text: string): string {
  return text
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{16,}|AIza[\w-]{30,})/g, '[…]')
    .replace(/(\b(?:bearer\s+|(?:api[_-]?key|access[_-]?token)["']?\s*[:=]\s*["']?))[^\s"',;]+/ig, '$1[…]')
}

export function creationHistoryLabel(text: unknown): string {
  return typeof text === 'string' ? redactCredentials(text).replace(/\s+/g, ' ').trim().slice(0, 96) : ''
}

/** Only the visible transcript and inert UI state may enter project storage.
 * A freshly opened project cannot replay a proposal or resume a live request. */
export function creationHistoryRecords(input: unknown, forDisk = true): CreationHistoryRecord[] {
  if (!Array.isArray(input)) return []
  const records: CreationHistoryRecord[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<CreationHistoryRecord>
    if (typeof row.id !== 'string' || !row.id || row.id.length > 256 || row.id.includes('\0')
      || (row.role !== 'user' && row.role !== 'assistant') || typeof row.content !== 'string') continue
    const record: CreationHistoryRecord = { id: row.id, role: row.role, content: redactCredentials(row.content) }
    if (Number.isFinite(row.createdAt)) record.createdAt = row.createdAt
    if (row.kind && kinds.includes(row.kind)) record.kind = row.kind
    const label = creationHistoryLabel(row.label)
    if (label) record.label = label
    if (row.status && statuses.includes(row.status)) {
      const interrupted = row.status === 'pending' || row.status === 'streaming'
      if (forDisk && interrupted && !record.content.trim()) continue
      record.status = forDisk && interrupted ? 'cancelled' : row.status
    }
    if (row.role === 'assistant' && row.creationAction && actions.includes(row.creationAction)) {
      record.creationAction = forDisk && row.creationAction === 'proposed' ? 'expired' : row.creationAction
    }
    records.push(record)
  }
  return records
}
