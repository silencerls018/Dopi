import { sourceText } from '../../../electron/i18n/uiText'
import { z } from 'zod'
import type { CrewActivityEvent } from '../ai/crewActivityModel'
import type { FinalVideoPromptsPayload, VideoPromptUnit } from './directorPromptCanvasDelivery'
import type { ScriptScene } from './scriptOutline'
import { normalizeVideoPromptLayout } from '../common/videoPromptLayout'
import { promptVariantDurationSeconds, promptVariantKeys, selectedPromptVariant, type PromptVariantKey } from '../../shared/promptDuration'

export type DirectorPromptVariant = PromptVariantKey
/** 未拆出场次的整篇剧本统一归到「全文」，不伪造 1-1 场次。 */
export const FULL_DOCUMENT_SCENE_CODE = '__full__'

export function fullDocumentPromptScene(): ScriptScene {
  return {
    id: 'scene-full-document',
    code: FULL_DOCUMENT_SCENE_CODE,
    title: sourceText('fullScript'),
    heading: '全文',
    startLine: 0,
    endLine: 0,
  }
}

export const archivedPromptUnitSchema = z.object({
  unitId: z.string().min(1),
  shotIds: z.array(z.string().min(1)).min(1),
  durationSeconds: z.number().int().positive(),
  audibleSpeaker: z.string(),
  audibleSpeakers: z.array(z.string().min(1)).optional(),
  prompt: z.string().min(1),
  editedPrompt: z.string().optional(),
})

export const directorPromptArchiveEntrySchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  sceneCode: z.string().min(1),
  sceneTitle: z.string(),
  scriptTitle: z.string(),
  completedAt: z.number().finite(),
  targetDurationSeconds: z.number().int().positive().optional(),
  variants: z.record(z.string().refine(key => promptVariantDurationSeconds(key) !== null), z.array(archivedPromptUnitSchema)),
})

export type ArchivedPromptUnit = z.infer<typeof archivedPromptUnitSchema>
export type DirectorPromptArchiveEntry = z.infer<typeof directorPromptArchiveEntrySchema>

/** Historical archives may retain multiple versions; new packages carry one selected version. */
export function directorPromptArchiveVariants(entry: DirectorPromptArchiveEntry): DirectorPromptVariant[] {
  return promptVariantKeys(entry.variants)
}

export type ArchivedPromptSelection = {
  entryId: string
  taskId: string
  scriptTitle: string
  sceneCode: string
  sceneTitle: string
  variant: DirectorPromptVariant
  unit: ArchivedPromptUnit
}

export function formatDirectorPromptForEditing(prompt: string): string {
  return normalizeVideoPromptLayout(prompt)
}

export function editableDirectorPrompt(unit: ArchivedPromptUnit): string {
  return unit.editedPrompt ?? formatDirectorPromptForEditing(unit.prompt)
}

function normalized(value: string): string {
  return value.trim().replace(/\s+/g, '').toLowerCase()
}

function sceneMentioned(source: string, scene: ScriptScene): boolean {
  const lower = source.toLowerCase()
  if (lower.includes(scene.heading.toLowerCase())) return true
  const escaped = scene.code.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?![-–—.\\p{L}\\p{N}])`, 'iu').test(lower)
}

/** Resolve the scene conservatively: explicit task metadata first, active scene canvas second. */
export function resolveDirectorPromptScene(
  event: Pick<CrewActivityEvent, 'title' | 'taskBody'>,
  scenes: readonly ScriptScene[],
  activeCanvasName = '',
): ScriptScene | null {
  // 一句话、散文或尚未写场号的剧本同样会产出导演提示词。以前这里返回 null，导致流程完成、
  // 画布也已投递，但创作页没有任何可见归档入口。归到「全文」比伪造 1-1 更符合用户原稿。
  if (!scenes.length) return fullDocumentPromptScene()
  const taskSource = `${event.title}\n${event.taskBody ?? ''}`
  const fromTask = scenes.filter((scene) => sceneMentioned(taskSource, scene))
  if (fromTask.length === 1) return fromTask[0]
  const fromCanvas = scenes.filter((scene) => sceneMentioned(activeCanvasName, scene))
  if (fromCanvas.length === 1) return fromCanvas[0]
  return scenes.length === 1 ? scenes[0] : null
}

function archiveUnit(unit: VideoPromptUnit): ArchivedPromptUnit {
  return {
    unitId: unit.unit_id,
    shotIds: [...unit.shot_ids],
    durationSeconds: unit.duration_seconds,
    audibleSpeaker: unit.audible_speaker ?? unit.audible_speakers?.join('、') ?? '',
    ...(unit.audible_speakers ? { audibleSpeakers: [...unit.audible_speakers] } : {}),
    prompt: unit.prompt,
  }
}

export function createDirectorPromptArchiveEntry(input: {
  event: Pick<CrewActivityEvent, 'id' | 'at'>
  taskId: string
  scene: ScriptScene
  payload: FinalVideoPromptsPayload
}): DirectorPromptArchiveEntry {
  const selected = selectedPromptVariant(input.payload)
  return {
    id: input.event.id,
    taskId: input.taskId,
    sceneCode: input.scene.code,
    sceneTitle: input.scene.title,
    scriptTitle: input.payload.script_title,
    completedAt: input.event.at || Date.now(),
    ...(selected ? { targetDurationSeconds: selected.targetDurationSeconds } : {}),
    variants: Object.fromEntries(promptVariantKeys(input.payload.variants).map(variant => [
      variant, (input.payload.variants[variant] ?? []).map(archiveUnit),
    ])),
  }
}

export function upsertDirectorPromptArchive(
  entries: readonly DirectorPromptArchiveEntry[],
  next: DirectorPromptArchiveEntry,
): DirectorPromptArchiveEntry[] {
  const existing = entries.find((entry) => entry.id === next.id)
  const merged = existing ? {
    ...next,
    variants: Object.fromEntries(directorPromptArchiveVariants(next).map((variant) => [
      variant,
      next.variants[variant].map((unit) => {
        const editedPrompt = existing.variants[variant]?.find((candidate) => candidate.unitId === unit.unitId)?.editedPrompt
        return editedPrompt === undefined ? unit : { ...unit, editedPrompt }
      }),
    ])) as DirectorPromptArchiveEntry['variants'],
  } : next
  if (existing && JSON.stringify(existing) === JSON.stringify(merged)) return entries as DirectorPromptArchiveEntry[]
  return [...entries.filter((entry) => entry.id !== next.id), merged]
    .sort((a, b) => a.completedAt - b.completedAt)
}

export function latestDirectorPromptArchiveForScene(
  entries: readonly DirectorPromptArchiveEntry[],
  sceneCode: string,
): DirectorPromptArchiveEntry | null {
  const code = normalized(sceneCode)
  return [...entries]
    .filter((entry) => normalized(entry.sceneCode) === code)
    .sort((a, b) => b.completedAt - a.completedAt)[0] ?? null
}

export function archivedPromptSelectionKey(selection: ArchivedPromptSelection): string {
  return `${selection.entryId}:${selection.variant}:${selection.unit.unitId}`
}
