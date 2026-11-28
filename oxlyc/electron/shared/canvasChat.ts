/** Persisted display records from actual canvas tool receipts. No raw transcripts, paths or credentials. */
import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from './dramaAnalysisTool'
export type CanvasChatReference = {
  kind: 'node' | 'group'
  id: string
  projectId: string
  canvasId: string
  label?: string
}

export type CanvasChatActivity = {
  id: string
  /** Host-authored notice shown directly in chat, rather than inside collapsed operation details. */
  kind?: 'notice' | 'question'
  question?: CanvasChatQuestion
  dramaTaskId?: string
  toolName: string
  label: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  startedAt?: number
  finishedAt?: number
  message?: string
  references?: CanvasChatReference[]
}

export type CanvasChatQuestion = {
  id: string
  prompt: string
  options: Array<{ id: string; label: string; value: string }>
  answer?: string
  directionCanvasId?: string
  directionNodeId?: string
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const identity = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 300
  && !Array.from(value).some(character => character.charCodeAt(0) < 32)
const display = (value: unknown, limit: number): string | undefined => typeof value === 'string' && value.trim()
  ? Array.from(value.slice(0, limit)).filter(character => character.charCodeAt(0) >= 32 || ['\t', '\n', '\r'].includes(character)).join('') : undefined
const timestamp = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function sanitizeCanvasChatQuestion(value: unknown): CanvasChatQuestion | undefined {
  if (!record(value) || !identity(value.id)) return undefined
  const prompt = display(value.prompt, 600)
  if (!prompt || !Array.isArray(value.options) || value.options.length < 2 || value.options.length > 6) return undefined
  const options = value.options.flatMap(option => {
    if (!record(option) || !identity(option.id)) return []
    const label = display(option.label, 100), text = display(option.value, 500)
    return label && text ? [{ id: option.id, label, value: text }] : []
  })
  if (options.length !== value.options.length || new Set(options.map(option => option.id)).size !== options.length) return undefined
  return { id: value.id, prompt, options, ...(identity(value.directionCanvasId) && { directionCanvasId: value.directionCanvasId }),
    ...(identity(value.directionCanvasId) && identity(value.directionNodeId) && { directionNodeId: value.directionNodeId }),
    ...(typeof value.answer === 'string' && options.some(option => option.id === value.answer) ? { answer: value.answer } : {}) }
}

export function sanitizeCanvasChatReferences(value: unknown): CanvasChatReference[] {
  if (!Array.isArray(value)) return []
  const output: CanvasChatReference[] = [], seen = new Set<string>()
  for (const row of value.slice(0, 1000)) {
    if (!record(row) || row.kind !== 'node' && row.kind !== 'group' || !identity(row.id) || !identity(row.projectId) || !identity(row.canvasId)) continue
    const key = JSON.stringify([row.projectId, row.canvasId, row.kind, row.id])
    if (seen.has(key)) continue
    seen.add(key)
    const label = display(row.label, 300)
    output.push({ kind: row.kind, id: row.id, projectId: row.projectId, canvasId: row.canvasId, ...(label ? { label } : {}) })
    if (output.length === 500) break
  }
  return output
}

export function sanitizeCanvasChatActivities(value: unknown): CanvasChatActivity[] {
  if (!Array.isArray(value)) return []
  const output = new Map<string, CanvasChatActivity>()
  for (const row of value.slice(-500)) {
    if (!record(row) || !identity(row.id) || !identity(row.toolName) || !['running', 'done', 'error', 'cancelled'].includes(String(row.status))) continue
    const label = display(row.label, 160)
    if (!label) continue
    const message = display(row.message, 500), references = sanitizeCanvasChatReferences(row.references)
    const question = row.kind === 'question' ? sanitizeCanvasChatQuestion(row.question) : undefined
    output.set(row.id, {
      id: row.id, toolName: row.toolName, label, status: row.status as CanvasChatActivity['status'],
      ...(row.toolName === DRAMA_ANALYSIS_TOOL && isDramaTaskId(row.dramaTaskId) && { dramaTaskId: row.dramaTaskId }),
      ...(row.kind === 'notice' ? { kind: 'notice' as const } : {}),
      ...(question ? { kind: 'question' as const, question } : {}),
      ...(timestamp(row.startedAt) ? { startedAt: row.startedAt } : {}),
      ...(timestamp(row.finishedAt) ? { finishedAt: row.finishedAt } : {}),
      ...(message ? { message } : {}), ...(references.length ? { references } : {}),
    })
  }
  return [...output.values()].slice(-200)
}
