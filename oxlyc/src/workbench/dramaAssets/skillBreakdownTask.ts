import { flowLabel } from './assetFlowLabels'
import { useSyncExternalStore } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DramaSkillSource } from '../../../electron/shared/dramaSkill'
import type { ModelOption } from '../../config/models'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import type { LibrarySession } from './librarySession'
import type { PairDecision } from './ImportIdentityChoices'
import type { DramaExecutionSelection } from './dramaExecutionSelection'
import type { DramaLibrary } from './model'
import type { BreakdownDraft } from './originalBreakdown'

export type SavedRun = {
  skillId: string
  promptSkillId?: string
  writingSnapshot?: {
    source: string; fingerprint: string; fromPackage?: boolean
    bound?: import('../../../electron/shared/dramaSkill').BoundWritingSkill
    attachments?: import('../../../electron/shared/canvasAttachments').CanvasAssistantAttachment[]
  }
  rules: string
  base: string
  supplement: boolean
  draft: BreakdownDraft
  continuity?: string
  engine?: string
  execution?: DramaExecutionSelection
  canvasId?: string
  segmentChat?: { unit: number; threadId: string }
}

export type SkillPreview = {
  library: DramaLibrary
  base?: DramaLibrary
  source: DramaSkillSource
  promptFile?: import('../../../electron/shared/drama/promptMarkdown').DramaPromptFile
  decisions?: PairDecision[]
}
type DraftSettings = { skillId: string; promptSkillId?: string; script: string; rules: string; supplement: boolean; engine: string; execution?: DramaExecutionSelection }
export type SkillBreakdownInput = DraftSettings & {
  regenerateRejected?: boolean
  canvasId: string
  session: LibrarySession
  preferences: CanvasAssistantPreferences
  model?: ModelOption
  saved: SavedRun | null
  revision: number
}

export type BreakdownPhase = 'preparing' | 'waiting' | 'receiving' | 'checking' | 'saving' | 'validating'
export type SkillBreakdownState = {
  status: 'idle' | 'running' | 'pausing' | 'paused' | 'error' | 'preview'
  input?: DraftSettings
  engine: string
  revision: number
  saved: SavedRun | null
  progress: string
  phase?: BreakdownPhase
  startedAt?: number
  replyCharacters?: number
  progressAt?: number
  error: string
  preview?: SkillPreview
}

const initial: SkillBreakdownState = {
  status: 'idle',
  engine: 'assistant',
  revision: 0,
  saved: null,
  progress: '',
  error: '',
}

export class SkillBreakdownTask {
  private state = initial
  private listeners = new Set<() => void>()
  private controller?: AbortController
  constructor(readonly projectId: string) {}

  snapshot = () => this.state
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  private publish(change: Partial<SkillBreakdownState>) {
    this.state = { ...this.state, ...change }
    if (change.progress) this.state.progressAt = Date.now()
    for (const notify of this.listeners) notify()
  }

  start = async (input: SkillBreakdownInput) => {
    if (this.controller) return
    if (input.session.projectId !== this.projectId) throw new Error(flowLabel('拆解任务所属项目与资产库不一致。'))
    const { saved, engine } = input
    const settings = {
      skillId: saved?.skillId ?? input.skillId,
      promptSkillId: saved ? saved.promptSkillId || '' : input.promptSkillId || '',
      rules: saved?.rules ?? input.rules,
      script: saved?.draft.script ?? input.script,
      supplement: saved?.supplement ?? input.supplement,
      engine,
      execution: input.execution ?? saved?.execution,
    }
    const captured = {
      ...input,
      ...settings,
      preferences: structuredClone(input.preferences),
      model: input.model && { ...input.model },
    }
    const document = input.session.snapshot().document
    const controller = new AbortController()
    this.controller = controller
    this.publish({
      status: 'running',
      input: settings,
      engine,
      revision: input.revision,
      saved: input.saved,
      progress: '正在准备拆解…',
      phase: 'preparing',
      startedAt: Date.now(),
      replyCharacters: undefined,
      error: '',
      preview: undefined,
    })
    let completed: Partial<SkillBreakdownState>
    try {
      const bridge = getDesktopBridge()?.dramaAssets
      if (!bridge?.beginDraft) throw new Error(flowLabel('请重新启动包含全场次总表 Skill 的桌面端。'))
      const token = await bridge.beginDraft(this.projectId, input.revision)
      try {
        const { runSkillBreakdown } = await import('./skillBreakdownRunner')
        const preview = await runSkillBreakdown(captured, token, document, controller.signal, {
          onProgress: (text, phase, replyCharacters) => {
            if (!controller.signal.aborted) this.publish({ progress: text, ...(phase && { phase, replyCharacters }) })
          },
          onCheckpoint: (saved, revision) => this.publish({ saved, revision }),
        })
        controller.signal.throwIfAborted()
        completed = { status: 'preview', preview, progress: '' }
      } finally {
        await bridge.endDraft(this.projectId, token)
      }
    } catch (error) {
      completed = controller.signal.aborted
        ? { status: 'paused', error: '已暂停，可继续拆解。', progress: '' }
        : { status: 'error', error: error instanceof Error ? error.message : String(error), progress: '' }
    }
    this.controller = undefined
    this.publish(completed)
  }

  pause = () => {
    if (!this.controller || this.state.status !== 'running') return
    this.publish({ status: 'pausing', progress: '正在暂停拆解…' })
    this.controller.abort()
  }

  review = (preview: SkillPreview, expected = preview.source, checkpoint?: { saved: SavedRun; revision: number }) => {
    if (this.state.status === 'preview' && this.state.preview?.source === expected) {
      this.publish({ preview, ...checkpoint })
    }
  }

  clear = () => {
    if (this.controller) return
    this.state = { ...initial }
    for (const notify of this.listeners) notify()
  }
}

// A renderer can temporarily have no mounted workbench for a running project.
const tasks = new Map<string, SkillBreakdownTask>()
export function getSkillBreakdownTask(projectId: string) {
  let task = tasks.get(projectId)
  if (!task) {
    task = new SkillBreakdownTask(projectId)
    tasks.set(projectId, task)
  }
  return task
}

export function useSkillBreakdownTask(task: SkillBreakdownTask) {
  return useSyncExternalStore(task.subscribe, task.snapshot)
}
