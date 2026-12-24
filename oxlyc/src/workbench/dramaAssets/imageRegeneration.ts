import { dramaCardImage } from '../../../electron/shared/drama/imageVersions'
import type { DramaGenerationRecord } from './generation'
import type { DramaImageWriting, ImagePromptText, VersionPrompt } from './generationWriting'
import { cleanSkillWriting } from './writingReport'

export const currentImageOption = { value: 'asset:image-version', label: '当前图片提示词' }

export function regenerationImage(record?: DramaGenerationRecord, mediaKey?: string) {
  if (!record) return
  if (!mediaKey) return dramaCardImage(record).image
  return [record.selected, record.provisional, ...record.history].find(image => image?.mediaKey === mediaKey)
}

/** Use the version visible on this card, even when it is still a candidate.
 * Never borrow a different image's prompt or the project's current Skill. */
export function currentImagePrompt(assetId: string, record?: DramaGenerationRecord): VersionPrompt | undefined {
  if (!record || (record.runId && (record.status === 'running' || record.status === 'recoverable'))) return
  const key = regenerationImage(record)?.mediaKey
  if (!key || record.turnaroundSources?.[key]) return
  const original = record.writingByImage?.[key]
  const text = record.editedPrompts?.[key] ?? (original && cleanSkillWriting(original))
  if (!text?.prompt.trim()) return
  return { assetId, mediaKey: key, prompt: text.prompt, negativePrompt: text.negativePrompt }
}

/** A concrete version already has separate, resolved fields. Reusing or editing
 * it must not create a new cached result for the Skill that wrote the original. */
export function imageVersionWriting(version: VersionPrompt, draft?: ImagePromptText): DramaImageWriting {
  const { prompt, negativePrompt } = draft ?? version
  return {
    prompt, negativePrompt, verbatimPromptFields: true,
    profile: { mode: 'asset', source: draft ? '本次手动编辑' : '图片版本提示词', fingerprint: '' },
  }
}
