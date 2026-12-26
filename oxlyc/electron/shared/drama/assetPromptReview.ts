import type { BoundWritingSkill } from '../dramaSkill'
import type { CanvasAssistantAttachment } from '../canvasAttachments'
import type { PromptProfile } from './originalBreakdownMerge'
import type { PromptChange } from './assetWriting'
import type { DramaAssetCategory, DramaLibrary } from './model'
import { includedProps } from './productionRules'
import { imagePromptBody } from './imagePromptBody'

export type WritingRules = {
  skillId: string; promptSkillId?: string; rules: string; profile: PromptProfile; attachments?: CanvasAssistantAttachment[]
  bound?: BoundWritingSkill
}

/** An older preview may store its writer ID beside the bound package instead of inside its profile. */
export function reviewedWritingProfile(writing: WritingRules | undefined) {
  if (!writing) return
  const { profile, bound, promptSkillId } = writing
  if (profile.promptSkillId !== undefined) return profile
  if (profile.mode === 'builtin') return { ...profile, promptSkillId: '' }
  if (bound && promptSkillId && bound.name === profile.source && bound.fingerprint === profile.fingerprint) return { ...profile, promptSkillId }
  return profile
}

export function promptChangeForCard(change: PromptChange) {
  return imagePromptBody(change)
}
export type PromptReview = {
  basis: string
  visualProfile?: DramaLibrary['visualProfile']
  category: DramaAssetCategory | 'all'
  scene: string
  selection: string
  wanted: string[]
  changed: (PromptChange & { included?: ReturnType<typeof includedProps> })[]
  accepted: string[]
  started?: boolean
  writing?: WritingRules
}

export async function promptReviewBasis(title: string, script: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([title, script]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Restore live asset references only for candidates whose inputs still match the project. */
export function restorePromptReview(value: unknown, initial: PromptReview, library: DramaLibrary) {
  if (value === null) return { review: initial, restored: false, outdated: 0 }
  const stored = value as PromptReview
  if (!stored || !Array.isArray(stored.wanted) || !Array.isArray(stored.accepted) || !Array.isArray(stored.changed)) {
    throw new Error('写词预览格式无效，请检查项目备份。')
  }
  if (stored.basis !== initial.basis) return { review: initial, restored: false, outdated: stored.changed.length }
  if (stored.changed.length && JSON.stringify(stored.visualProfile) !== JSON.stringify(library.visualProfile))
    return { review: { ...initial, changed: [], accepted: [] }, restored: false, outdated: stored.changed.length }
  const assets = new Map(library.assets.filter(a => !a.archived).map(a => [a.id, a]))
  const wanted = new Set(stored.wanted.filter(id => assets.has(id)))
  let outdated = 0
  const changed = stored.changed.flatMap(change => {
    const current = assets.get(change.asset.id)
    if (!current || !wanted.has(current.id)) return []
    if (JSON.stringify(current) === JSON.stringify(change.asset) &&
        JSON.stringify(change.included ?? []) === JSON.stringify(includedProps(current.id, library.assets))) {
      return [{ ...change, asset: current }]
    }
    // A crash may follow a successful adoption but precede clearing the preview receipt.
    if (current.prompt === promptChangeForCard(change) && current.sourcePrompt === current.prompt &&
        JSON.stringify(current.statePrompts) === JSON.stringify(change.statePrompts) &&
        (!change.editPrompt || current.dependencies.every(dep => dep.editPrompt === change.editPrompt)) &&
        (JSON.stringify(current.writingProfile) === JSON.stringify(stored.writing?.profile) ||
          JSON.stringify(current.writingProfile) === JSON.stringify(reviewedWritingProfile(stored.writing)))) wanted.delete(current.id)
    else outdated++
    return []
  })
  const ready = new Set(changed.map(c => c.asset.id))
  return { review: { ...stored, wanted: [...wanted], changed, accepted: stored.accepted.filter(id => ready.has(id)) }, restored: true, outdated }
}
