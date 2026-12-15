import type { ModelArchetype } from '../../../config/modelArchetypes'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import { asTrimmedString, readStringArray, uniqueStrings } from './catalogTaskResolve'
import { automaticReferenceMode, currentArchetypeMode } from '../nodes/controls/archetypeMeta'
import { asUrl } from './referenceUrl'

/** Reconcile only the request copy. A linked image can also be reported as
 * firstFrameUrl by the generic resolver, even on an ordinary image node. */
export function prepareDoubaoReferences(
  vendor: string,
  meta: Record<string, unknown>,
  references: Partial<ResolvedGenerationReferences>,
  picked: readonly string[] | undefined,
  archetype: ModelArchetype | null,
): Partial<ResolvedGenerationReferences> {
  const video = vendor === 'doubao-native-video'
  if (video && references.pendingMediaReference)
    throw new Error('豆包视频的参考素材尚未就绪，请检查上游节点。')
  const images = uniqueStrings([
    ...(references.orderedReferenceImages ?? []),
    ...(!references.orderedReferenceImages || video ? references.referenceImages ?? [] : []),
    ...readStringArray(meta.referenceImages),
    ...(video ? [asTrimmedString(references.firstFrameUrl) || asTrimmedString(meta.firstFrameUrl) || asTrimmedString(meta.first_frame_url)] : []),
    ...readStringArray(meta.referenceImageUrls),
    asTrimmedString(meta.referenceImageUrl),
    ...(references.styleReferenceImages ?? []),
    ...(references.characterReferenceImages ?? []),
    ...(references.compositionReferenceImages ?? []),
  ])
  const videos = uniqueStrings([...(references.referenceVideos ?? []), ...readStringArray(meta.referenceVideoUrls)])
  const audios = uniqueStrings([...(references.referenceAudios ?? []), ...readStringArray(meta.referenceAudioUrls)])
  const otherMedia = references.relayFromVideoUrl || meta.sourceVideoUrl || videos.length || audios.length
  const frames = [references.firstFrameUrl, references.lastFrameUrl, meta.firstFrameUrl, meta.lastFrameUrl].filter(Boolean)
  if (video) {
    if (references.lastFrameUrl || meta.lastFrameUrl || meta.last_frame_url)
      throw new Error('豆包视频不支持指定尾帧，请移除尾帧，或将它改为普通参考图。')
    if (references.relayFromVideoUrl || meta.sourceVideoUrl)
      throw new Error('豆包视频不支持此视频输入方式。请移除源视频，或使用支持参考视频的模型添加素材。')
  } else if (otherMedia || references.lastFrameUrl || meta.lastFrameUrl || frames.some(url => !images.includes(asTrimmedString(url))))
    throw new Error('豆包图生图仅支持图片参考，请移除视频、音频和首尾帧素材。')
  if (!images.length && !videos.length && !audios.length && picked?.length) {
    // Older snapshots can store direct URLs or unresolved node IDs. Never
    // treat an ID as a file or submit a text-only task for a pending input.
    const urls = picked.map(asUrl)
    if (urls.some(url => !url)) throw new Error('豆包参考图尚未就绪，请检查上游图片。')
    images.push(...uniqueStrings(urls))
  }
  if (!images.length && !videos.length && !audios.length) {
    const requested = (meta.archetype as { modeId?: string } | undefined)?.modeId
    if (video && requested === 'image_to_video') throw new Error('豆包图生视频需要参考素材，请先连接或上传素材。')
    if (archetype && currentArchetypeMode(archetype, meta).transportTaskKind === 'image_edit')
      throw new Error('豆包图生图需要参考图片，请先连接或上传图片。')
    return references
  }
  const edit = archetype && automaticReferenceMode(archetype)
  if (!archetype || !edit) throw new Error(video
    ? '当前豆包视频型号仅支持文字描述，请选择支持参考素材的型号。'
    : '当前豆包模型不支持图生图，请重新选择图片模型。')
  // Validate before the generic slot projection truncates arrays. The account
  // can have smaller limits than the node's saved profile or preview.
  for (const [kind, urls, unit, label] of [
    ['image_ref', images, '张', '参考图'], ['video_ref', videos, '段', '参考视频'], ['audio_ref', audios, '段', '参考音频'],
  ] as const) {
    if (!urls.length) continue
    const slot = edit.slots.find(item => item.kind === kind)
    if (!slot) throw new Error(`当前豆包模型不支持${label}，请移除该素材或更换模型。`)
    if (urls.length > slot.max) throw new Error(`当前豆包模型最多支持 ${slot.max} ${unit}${label}，请减少素材数量。`)
  }
  const maxMedia = edit.maxMediaReferences
  if (video && maxMedia && videos.length + audios.length > maxMedia)
    throw new Error(`当前豆包模型的参考视频和音频合计最多 ${maxMedia} 段，请减少素材数量。`)
  meta.archetype = { id: archetype.id, modeId: edit.id }
  delete meta.firstFrameUrl
  if (video) {
    delete meta.first_frame_url
    if (videos.length) meta.referenceVideoUrls = videos
    if (audios.length) meta.referenceAudioUrls = audios
  }
  meta.referenceImages = images
  return { ...references, ...(video ? { firstFrameUrl: undefined } : {}), orderedReferenceImages: images }
}
