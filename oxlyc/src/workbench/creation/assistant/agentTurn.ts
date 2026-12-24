import type { TextApiChoice } from '../../../../electron/catalog/textApiSelectionContract'
import { reported, type CreationAgentRequest } from '../../../../electron/shared/creationAgent'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useWorkbenchStore } from '../../workbenchStore'
import { readCanvasScriptScene } from '../../generationCanvas/agent/canvasScriptScene'
import { isCreationProjectReady } from '../creationBackgroundTurn'
import { extractWorkbenchDocumentText } from '../creationAiModes'
import type { ScriptScene } from '../scriptOutline'
import { applyWriterEdit, canApplyWriterEdit, captureWriterTarget, selectedPassage } from '../writer/writerEdit'
import { runWriterTask, readWriterSource, type WriterMode, type WriterScope } from '../writer/writerTask'
import { createCanvasSession, type CanvasPreview } from './canvasAgent'
import type { CreationMessage } from './history'
import type { AssistantStrings } from './strings'

export type Source = WriterScope | 'auto'
export interface Interaction {
  original?: string
  hint?: string
  rows?: { title: string; detail: string }[]
  apply?: CanvasPreview['apply']
  reveal?: () => void
  undo?: () => void
}
export type TurnResult = { text: string; kind?: CreationMessage['kind']; interaction?: Interaction }
export type Turn = {
  projectId: string
  scene: ScriptScene | null
  selected: string
  source: Source
  mode?: WriterMode
  message: string
  model?: TextApiChoice
  hasChoices?: boolean
  language: string
  ui: AssistantStrings
  sceneError: (error: string, code: string) => string
}

export function previousTurns(messages: CreationMessage[]) {
  const history: NonNullable<CreationAgentRequest['history']> = []
  let remaining = 32000
  for (let i = messages.length - 1; i > 0 && history.length < 24; i--) {
    const reply = messages[i], ask = messages[i - 1]
    if (reply.role !== 'assistant' || ask.role !== 'user' || (reply.status && reply.status !== 'done')) continue
    const content = reply.content + (reply.action ? '\n[Action: ' + reply.action + ']' : '')
    remaining -= ask.content.length + content.length
    if (remaining < 0) break
    history.unshift({ role: 'user', content: ask.content }, { role: 'assistant', content })
    i--
  }
  return history
}

/** Resolve the source only on send. Never save the hidden source or tool payloads to the conversation. */
export function prepareTurn(turn: Turn) {
  const { projectId, source, selected, scene, message, mode, model, ui } = turn
  const store = useWorkbenchStore.getState()
  const doc = store.workbenchDocument
  const ready = () => {
    if (!projectId || !isCreationProjectReady(projectId)) throw new Error(ui.stale)
  }
  ready()
  if (message.length > 32000) throw new Error(ui.tooLong)
  const passage = (scope: WriterScope) => {
    if (doc !== useWorkbenchStore.getState().workbenchDocument ||
      (scope === 'selection' && selectedPassage(store.creationDocumentTools?.readSelectionText() ?? '') !== selected))
      throw new Error(ui.stale)
    const text = readWriterSource(scope, selected, scene, () => extractWorkbenchDocumentText(doc))
    if (!text) throw new Error(ui.need)
    if (text.length > 32000) throw new Error(ui.tooLong)
    const label = scope === 'scene' && scene ? scene.code : ui[scope]
    return { label, text }
  }
  function lookup(query: string) {
    ready()
    if (doc !== useWorkbenchStore.getState().workbenchDocument) throw new Error(ui.stale)
    const result = readCanvasScriptScene(query, projectId, () => doc)
    if (result && 'error' in result) throw new Error(turn.sceneError(result.error, result.code))
    if (result) return { label: result.sceneReference.code, text: result.sceneReference.text }
  }
  const reference = source === 'auto' || source === 'none'
    ? source === 'auto' && !reported.test(message) ? lookup(message) : undefined
    : passage(source)
  if (mode && !reference && !message) throw new Error(ui.need)
  const target = mode && reference && !(source === 'full' && scene)
    ? captureWriterTarget(source === 'selection', reference.text) : null
  const canvas = !mode ? createCanvasSession(projectId) : undefined
  const local = !reference ? canvas?.local(message) : undefined
  if (!local && !model) throw new Error(turn.hasChoices ? ui.chooseModel : ui.connect)
  const run = async (history: CreationMessage[], signal: AbortSignal, onDelta: (text: string) => void,
    onActivity: (value: string) => void, onRead: (label: string) => void): Promise<TurnResult> => {
    if (local) return { text: local.text, kind: 'canvas', interaction: local.preview }
    if (!model) throw new Error(ui.connect)
    if (mode) {
      const original = reference?.text || message
      const text = await runWriterTask({ projectId, model, mode, original, note: reference ? message : '', signal, onDelta })
      if (!text) throw new Error(ui.failed)
      if (!reference) return { text, kind: mode }
      const interaction: Interaction = { original }
      const append = mode === 'continue'
      if (mode !== 'review') {
        if (canApplyWriterEdit(target, text, append)) interaction.apply = () => {
          ready()
          if (useWorkbenchStore.getState().workbenchDocument !== doc) throw new Error(ui.changed)
          const undo = applyWriterEdit(target, text, append)
          if (!undo) throw new Error(ui.changed)
          return { undo() { ready(); if (!undo()) throw new Error(ui.undoFailed) } }
        }
        else interaction.hint = original === text ? ui.noChange : ui.copyOnly
      }
      return { text, kind: mode, interaction }
    }
    const agent = getDesktopBridge()?.creationAgent
    if (!agent || !canvas) throw new Error(ui.unavailable)
    const requestId = crypto.randomUUID()
    const cancel = () => { void agent.cancel(requestId).catch(() => {}) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const result = await agent.run({
        requestId, projectId, canvasId: canvas.canvasId, message, language: turn.language,
        vendorKey: model.vendorKey, modelKey: model.modelKey, reference, history: previousTurns(history),
      }, {
        onDelta, onActivity: kind => onActivity(ui[kind]),
        queryCanvas: async query => { signal.throwIfAborted(); ready(); return canvas.read(query) },
        readScene: source !== 'auto' || reference ? undefined : async code => {
          signal.throwIfAborted()
          ready()
          const ref = /\d/u.test(code) ? lookup('读取剧本场次 ' + code) : passage('scene')
          if (!ref) throw new Error(ui.need)
          onRead(ref.label)
          return ref
        },
      })
      signal.throwIfAborted()
      ready()
      if (result.proposal) return { text: result.text, kind: 'canvas', interaction: canvas.preview(result.proposal) }
      if (!result.text.trim()) throw new Error(ui.failedChat)
      return { text: result.text }
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  return { label: reference?.label, run }
}
