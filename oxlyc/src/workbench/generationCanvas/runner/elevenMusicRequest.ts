import { elevenAudioMode } from '../../../../electron/catalog/elevenLabsMusicPlan'
import { elevenLabsPurpose } from '../../../../electron/catalog/elevenLabsSchema'
import { buildArrangement, musicDuration } from '../../../../electron/catalog/elevenMusicArrangement'
import { musicOutputOptions } from '../../../../electron/catalog/elevenMusicOptions'
import type { ArchetypeMode } from '../../../config/modelArchetypes'
import { readStringArray, uniqueStrings } from './catalogTaskResolve'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'

export function musicIssue(meta: Record<string, unknown>, mode: string) {
  const model = String(meta.modelKey || '')
  try {
    musicOutputOptions(mode, model, meta)
    if (mode === 'arrange_music') buildArrangement(model, meta.music_arrangement)
    if (
      mode === 'video_music' &&
      String(meta.video_tags || '')
        .split(/[,，、;；\n]+/)
        .filter((s) => s.trim()).length > 10
    )
      return '最多填写 10 个风格标签。'
    if (
      (mode === 'music' && !meta.music_auto_length) ||
      mode === 'reference_music' ||
      (mode === 'inpaint' && ['before', 'after'].includes(String(meta.edit_direction)))
    )
      musicDuration(meta.music_length_ms ?? 30000)
  } catch (e) {
    return e instanceof Error ? e.message : '请检查配乐参数。'
  }
  return ''
}

/** Check the whole sequence before the generic reference builder caps the list. */
export function validateElevenInputs(
  meta: Record<string, unknown>,
  mode: ArchetypeMode,
  references: Partial<ResolvedGenerationReferences>,
) {
  if (!elevenLabsPurpose(meta)) return
  if (elevenLabsPurpose(meta) === 'music' || elevenLabsPurpose(meta) === 'stems') {
    const issue = musicIssue(meta, mode.id)
    if (issue) throw new Error(issue)
  }
  if (mode.slots.some((slot) => slot.kind === 'audio_ref')) {
    const audios = uniqueStrings([...(references.referenceAudios || []), ...readStringArray(meta.referenceAudioUrls)])
    if (audios.length !== 1) throw new Error('请连接或上传一个输入音频；每次只能处理一个。')
  }
  if (mode.id === 'video_music') {
    const slot = mode.slots.find((slot) => slot.kind === 'video_ref')
    const videos = uniqueStrings([...(references.referenceVideos || []), ...readStringArray(meta.referenceVideoUrls)])
    if (!slot || videos.length < slot.min || videos.length > slot.max)
      throw new Error('视频配乐需要连接或上传 1–10 个视频。')
  }
}

/** Hidden uploads remain in the editable node. Only the selected slot goes into archetypeInput. */
export function omitElevenDrafts(requestMeta: Record<string, unknown>) {
  delete requestMeta.elevenLabsClone
  delete requestMeta.elevenLabsSelectedVoice
  delete requestMeta.elevenLabsVoiceMode
  delete requestMeta.audioRangeSource
  delete requestMeta.musicVideoOrder
  delete requestMeta.music_finetune_name
  delete requestMeta.music_plan_prompt
  delete requestMeta.music_plan_length
  if (elevenAudioMode(requestMeta, '') !== 'arrange_music') delete requestMeta.music_arrangement
  if (elevenLabsPurpose(requestMeta) === 'music') {
    delete requestMeta.referenceVideoUrls
    delete requestMeta.referenceAudioUrls
  }
}
