import type { CanvasAssistantAttachment } from './canvasAttachments'
import { isBoundWritingSkillId } from './boundWritingSkillId'

export const bundledDramaSkillId = 'builtin:drama-master-table-1.7.1'
/** A project-wide asset writer still has draft-only permissions, even on resume. */
export const miniMaxAssetWriterThread = 'drama-draft-project-writer'
export const isDramaDraftThread = (id?: string) => id === miniMaxAssetWriterThread
  || !!id && /^drama-draft-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)

/** Asset writing supplies inline rules or a bound writer. Script breakdown also supplies its master-table Skill. */
export function isDramaAssetWritingTurn(input: { threadId: string; skills: { id: string }[] }) {
  return isDramaDraftThread(input.threadId) && (input.skills.length === 0
    || input.skills.length === 1 && isBoundWritingSkillId(input.skills[0].id))
}

/** Both script breakdown and asset previews consume a single completed answer. */
export function needsFinalDramaReply(input: { scope?: 'drama' | 'music'; threadId: string; skills: { id: string }[] }) {
  return input.scope === 'drama' || (!input.scope && isDramaAssetWritingTurn(input))
}

/** The start handler also verifies the window's active lease and the primary Skill's name. */
export function isDramaDraftSkillPair(ids: unknown[], threadId: unknown, token: unknown) {
  return ids.length === 2 && typeof token === 'string' && !!token && typeof threadId === 'string'
    && isDramaDraftThread(threadId) && !isBoundWritingSkillId(ids[0]) && isBoundWritingSkillId(ids[1])
}

export type DramaSkillInfo = {
  name: string
  version: string
  sha256: string
  instructions: string
  references: { path: string; text: string }[]
  promptSource: string
  packagePrompt?: string
  packageFingerprint?: string
  promptAttachments?: CanvasAssistantAttachment[]
}

export type DramaPromptSkill = {
  name: string
  rules: string
  fingerprint: string
  attachments?: CanvasAssistantAttachment[]
}

/** Immutable package selected for one run. Its resources stay on the host until requested. */
export type BoundWritingSkill = { id: string; name: string; description: string; fingerprint: string }
export type WritingSkillResource = { path: string } & (
  { text: string } | { attachment: CanvasAssistantAttachment } | { entries: string[] }
)

export type DramaWritingSkillInventory = {
  directory: string
  entries: { id: string; name: string; description: string; fileName: string; sourceType: 'folder' | 'zip' | 'skill' | 'markdown' | 'json' }[]
  hiddenInstalledIds?: string[]
  projectDefault?: string
  hasWritingSelection?: boolean
  inheritedFromImport?: boolean
  unavailable?: boolean
}

export type DramaSkillSource = {
  skillId: string
  version: string
  sha256: string
  promptSource: string
  promptSkillId?: string
  raw: Record<string, unknown>
  script: string
  sourceChecked: boolean
  html: string
}

export type DramaDraftSnapshot = { revision: number; value: unknown }
