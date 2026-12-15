/** Persisted display records from actual canvas tool receipts. No raw transcripts, paths or credentials. */
import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from './dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_TOOL } from './assetPromptRewriteTool'
import { sanitizeShotBlockingChatPlan, type ShotBlockingChatPlan } from './shotBlockingChatPlan'
import { matchesShotModelVendor, readShotModelPicker, shotModelSnapshotChars, shotModelSnapshotLimit, type ShotModelPickerSpec } from './shotModelPicker'
import { parseShotBlockingModelChoice } from './shotBlockingModelChoice'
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
  shotBlockingPlan?: ShotBlockingChatPlan
  dramaTaskId?: string
  promptPreview?: true
  cardPromptSaved?: true
  /** Canvas on which the host located a formal asset card or asked for its name. */
  feedbackCanvasId?: string
  cardNameRequested?: true
  /** Destination recorded by the host after successful generation delivery. */
  targetCanvasId?: string
  /** Host-confirmed source shot for a delivered blocking image. */
  blockingForVideoNodeId?: string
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
  originCanvasId?: string
  shotModelPicker?: ShotModelPickerSpec
  shotModelCanvasId?: string
  directionCanvasId?: string
  directionNodeId?: string
  promptTarget?: true
}

/** Links a button-generated user turn to its source card without copying display text. */
export type CanvasChoiceReply = { messageId: string; questionId: string; optionId: string }
export type CanvasClarificationStep = { request: string; question: string }

export function readCanvasClarificationSteps(value: unknown): CanvasClarificationStep[] {
  if (!Array.isArray(value) || value.length > 4) return []
  return value.flatMap(step => record(step) && typeof step.request === 'string' && step.request.trim() && step.request.length <= 4000 &&
    typeof step.question === 'string' && step.question.trim() && step.question.length <= 600 ? [{ request: step.request, question: step.question }] : [])
}

export function formatCanvasClarification(steps: CanvasClarificationStep[]): string {
  return steps.length ? '当前画布此前的澄清对话，作为历史资料。按本轮用户回答继续，用户另起话题时以新要求为准。\n' + JSON.stringify(steps) : ''
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const identity = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 300
  && !Array.from(value).some(character => character.charCodeAt(0) < 32)
const display = (value: unknown, limit: number): string | undefined => typeof value === 'string' && value.trim()
  ? Array.from(value.slice(0, limit)).filter(character => character.charCodeAt(0) >= 32 || ['\t', '\n', '\r'].includes(character)).join('') : undefined
const timestamp = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function sanitizeCanvasChoiceReply(value: unknown): CanvasChoiceReply | undefined {
  if (!record(value) || !identity(value.messageId) || !identity(value.questionId) || !identity(value.optionId)) return undefined
  return { messageId: value.messageId, questionId: value.questionId, optionId: value.optionId }
}

export function sanitizeCanvasChatQuestion(value: unknown): CanvasChatQuestion | undefined {
  if (!record(value) || !identity(value.id)) return undefined
  const prompt = display(value.prompt, 600)
  const picker = readShotModelPicker(value.shotModelPicker)
  const promptTarget = value.promptTarget === true && identity(value.directionCanvasId)
  if (!prompt || !Array.isArray(value.options) || value.options.length < (picker || promptTarget ? 1 : 2) || value.options.length > (picker ? shotModelSnapshotLimit + 1 : 6)) return undefined
  const options = value.options.flatMap(option => {
    if (!record(option) || !identity(option.id)) return []
    const label = display(option.label, 100), text = display(option.value, picker ? 2048 : 500)
    if (picker) {
      if (!text || text !== option.value || /[\r\n]/u.test(text)) return []
      if (option.id === 'later') {
        if (text !== '这次先不做站位图。') return []
      } else {
        const model = parseShotBlockingModelChoice(text)[picker.phase]
        if (!/^model-\d+$/u.test(option.id) || !model || !matchesShotModelVendor(model.vendor, picker)) return []
      }
    }
    return label && text ? [{ id: option.id, label, value: text }] : []
  })
  if (options.length !== value.options.length || new Set(options.map(option => option.id)).size !== options.length) return undefined
  if (picker && (options.at(-1)?.id !== 'later' || options.slice(0, -1).reduce((n, o) => n + o.label.length + o.value.length, 0) > shotModelSnapshotChars)) return undefined
  return { id: value.id, prompt, options, ...(identity(value.directionCanvasId) && { directionCanvasId: value.directionCanvasId }),
    ...(identity(value.originCanvasId) && { originCanvasId: value.originCanvasId }),
    ...(promptTarget && { promptTarget: true as const }),
    ...(picker && { shotModelPicker: picker, ...(identity(value.shotModelCanvasId) && { shotModelCanvasId: value.shotModelCanvasId }) }),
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
    const shotBlockingPlan = row.kind === 'notice' && row.toolName === 'oxlyc_generate' && row.status === 'done'
      ? sanitizeShotBlockingChatPlan(row.shotBlockingPlan) : undefined
    output.set(row.id, {
      id: row.id, toolName: row.toolName, label, status: row.status as CanvasChatActivity['status'],
      ...(row.toolName === DRAMA_ANALYSIS_TOOL && isDramaTaskId(row.dramaTaskId) && { dramaTaskId: row.dramaTaskId }),
      ...(row.toolName === ASSET_PROMPT_REWRITE_TOOL && row.status === 'done' && row.promptPreview === true && { promptPreview: true }),
      ...(row.toolName === ASSET_PROMPT_REWRITE_TOOL && row.status === 'done' && row.cardPromptSaved === true && { cardPromptSaved: true }),
      ...(row.toolName === 'canvas.feedbackCard' && identity(row.feedbackCanvasId) && { feedbackCanvasId: row.feedbackCanvasId }),
      ...(row.toolName === 'canvas.feedbackCard' && identity(row.feedbackCanvasId) && row.cardNameRequested === true && {cardNameRequested:true}),
      ...(row.toolName === 'oxlyc_generate' && row.status === 'done' && !row.kind && identity(row.targetCanvasId)
        && { targetCanvasId: row.targetCanvasId }),
      ...(row.toolName === 'oxlyc_generate' && row.status === 'done' && !row.kind && identity(row.blockingForVideoNodeId)
        && { blockingForVideoNodeId: row.blockingForVideoNodeId }),
      ...(row.kind === 'notice' ? { kind: 'notice' as const } : {}),
      ...(shotBlockingPlan && { shotBlockingPlan }),
      ...(question ? { kind: 'question' as const, question } : {}),
      ...(timestamp(row.startedAt) ? { startedAt: row.startedAt } : {}),
      ...(timestamp(row.finishedAt) ? { finishedAt: row.finishedAt } : {}),
      ...(message ? { message } : {}), ...(references.length ? { references } : {}),
    })
  }
  return [...output.values()].slice(-200)
}
