import { parseDramaCardReference, decodePromptMentionUrl } from '../shared/drama/cardReference'
import { hasExplicitImageNumbers, imageCopyMap } from '../shared/drama/imageReferenceCopies'
import { diagramUrlMatcher, videoDiagramIdentities } from '../shared/blockingVideoReferences'
import { identicalProjectImages } from '../assets/identicalProjectImages'
import { isVideoReferenceImageUrl, needsVideoAssetDirectory, hasVideoCardMentions, resolveVideoCardSubmission, videoPromptReferenceMedia } from '../shared/drama/videoCardSubmission'
import { readDramaVideoAssets } from '../dramaAssets/videoAssetDirectory'
import { projectDirById } from '../projects/repository'
import { SIXHOME_MENTION_LABELS } from '../catalog/sixhomeContract'
import type { CanvasCardScope } from '../shared/drama/canvasCardImage'
import type { ProjectGateway } from './gateway'

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : []
}

function usesFramePositions(extras: Record<string, unknown>, meta?: Record<string, unknown>, canvas?: CanvasCardScope) {
  if (canvas?.edges?.some(edge => edge.target === canvas.targetId && 'mode' in edge &&
    (edge.mode === 'first_frame' || edge.mode === 'last_frame'))) return true
  for (const record of [extras, meta]) {
    if (!record) continue
    if (record.firstFrameUrl || record.lastFrameUrl || record.first_frame_url || record.last_frame_url) return true
    const mode = (record.archetype as { modeId?: string } | undefined)?.modeId ?? record.modeId
    if (typeof mode === 'string' && /^(?:first[-_]?last|frames?|single|i2v)$/iu.test(mode)) return true
  }
  return false
}

/** Headless video generation accepts the standard reference arrays instead of a renderer slot model. */
export async function capabilityVideoCardInput(projectId: string, prompt: string, vendor: string, extras: Record<string, unknown>,
  meta?: Record<string, unknown>, verify = false, diagrams: readonly string[] = [], canvas?: CanvasCardScope,
  readOtherCanvases?: ProjectGateway['readOtherReferenceCanvases']) {
  const explicitArrays = ['input_urls', 'image_urls', 'images', 'reference_images', 'reference_image_urls']
  const arrays = explicitArrays.filter(key => Array.isArray(extras[key]))
  const images = [...arrays.flatMap(key => strings(extras[key])), ...strings(extras.referenceImages),
    ...strings(extras.referenceImageUrls ?? meta?.referenceImageUrls)]
  const singleKeys = ['image_url', 'image', 'firstFrameUrl', 'lastFrameUrl'].filter(key => typeof extras[key] === 'string' && extras[key])
  const singles = singleKeys.map(key => String(extras[key]))
  const hasCards = hasVideoCardMentions(prompt) || needsVideoAssetDirectory(prompt, meta?.videoAssetBindings)
    || [...images, ...singles].some(url => parseDramaCardReference(url))
  const resolveMedia = verify || meta?.verifyVideoCardMentions || hasCards || diagrams.length || videoPromptReferenceMedia(prompt).length
  const compare = !singles.length && !hasExplicitImageNumbers(prompt) && !usesFramePositions(extras, meta, canvas) &&
    !extras.archetypeInput
  async function copies(urls: string[]) {
    if (!compare || urls.length < 2) return new Map<string, string>()
    const diagram = diagramUrlMatcher(videoDiagramIdentities(prompt, meta, [...(canvas?.diagramUrls ?? []), ...diagrams], canvas?.canvasId))
    const reserved = new Set(['styleReferenceImages', 'characterReferenceImages', 'compositionReferenceImages',
      'referenceVideoUrls', 'referenceAudioUrls'].flatMap(key => [...strings(extras[key]), ...strings(meta?.[key])]))
    return imageCopyMap(projectId, urls.filter(url => isVideoReferenceImageUrl(url) && !diagram(url) && !reserved.has(url)), identicalProjectImages)
  }
  if (!resolveMedia) {
    // Preserve direct, unstructured calls exactly unless the ordinary array itself contains a duplicate.
    if (!compare || images.length < 2 || prompt.includes('@[asset:')) return
    const keys = [...arrays, 'referenceImages', 'referenceImageUrls'].filter(key => Array.isArray(extras[key]) &&
      extras[key].length > 1 && extras[key].every(value => typeof value === 'string'))
    const aliases = await copies(keys.flatMap(key => strings(extras[key])))
    if (!aliases.size) return
    const originals = new Set(aliases.values())
    const output = { ...extras }
    for (const key of keys) {
      const seen = new Set<string>()
      const values = strings(extras[key])
      const retained = values.filter(url => {
        const original = aliases.get(url) ?? url
        if (!originals.has(original)) return true
        if (seen.has(original)) return false
        seen.add(original)
        return true
      })
      if (retained.length < values.length) output[key] = retained
    }
    if (keys.some(key => output[key] !== extras[key])) return { prompt, hasReferences: true, extras: output }
    return
  }
  const root = hasCards ? projectDirById(projectId) : undefined
  const otherCanvases = hasCards && canvas?.canvasId && readOtherCanvases ? await readOtherCanvases(canvas.canvasId) : canvas?.otherCanvases
  const resolved = resolveVideoCardSubmission(projectId, prompt, root ? readDramaVideoAssets(root, projectId) : [], false, {
    nodes: canvas?.nodes ?? [], targetId: canvas?.targetId ?? '', ...canvas, otherCanvases, targetMeta: meta, videoAssetBindings: meta?.videoAssetBindings,
  })
  const videos = new Set(strings(extras.referenceVideoUrls ?? meta?.referenceVideoUrls))
  const audios = new Set(strings(extras.referenceAudioUrls ?? meta?.referenceAudioUrls))
  for (const row of resolved.media) {
    if (row.kind === 'video') videos.add(row.url)
    if (row.kind === 'audio') audios.add(row.url)
  }
  const originals = images.filter(url => {
    if (/\.(?:mp4|webm|mov|mkv|m4v|avi)(?:[?#]|$)/i.test(url)) videos.add(url)
    if (/\.(?:wav|mp3|m4a|flac|aac|ogg|opus)(?:[?#]|$)/i.test(url)) audios.add(url)
    return !videos.has(url) && !audios.has(url)
  })
  const slots = { ...extras }
  const frames: string[] = []
  for (const key of singleKeys) {
    const url = resolved.fixedImageUrl(String(extras[key]))
    if (url) {
      slots[key] = url
      frames.push(url)
    } else delete slots[key]
  }
  const ordered = [...new Set([...originals.map(resolved.imageUrl).filter((url): url is string => !!url), ...frames, ...resolved.images.keys(), ...diagrams])]
  const aliases = await copies(ordered)
  const urls = [...new Set(ordered.map(url => aliases.get(url) ?? url))]
  // Preserve the meaning of explicitly ordered frame slots. A body using only these slots cannot carry extra images.
  if (frames.length && !arrays.length && (urls.length !== new Set(frames).size || !frames.every((url, i) => urls[i] === url)))
    throw new Error('已指定的首尾帧或单图片参数无法容纳提示词中的全部参考图，请在画布中选择多图模式。')
  if (urls.length && !diagrams.length && extras.archetypeInput && Object.keys(extras.archetypeInput).some(key => /image|frame|input_urls|contents/i.test(key)))
    throw new Error('此视频有单独指定的模型图片槽位，请在画布中核对槽位与提示词的参考顺序，再生成视频。')
  const label = (kind: 'image' | 'video' | 'audio') => vendor === 'sixhome' && kind !== 'video' ? SIXHOME_MENTION_LABELS[kind] : kind
  const text = resolved.prompt.replace(/@\[asset:([^\]]+)\]/g, (_: string, payload: string) => {
    const url = decodePromptMentionUrl(payload)
    for (const [kind, files] of [['image', urls], ['video', [...videos]], ['audio', [...audios]]] as const) {
      const i = files.indexOf(kind === 'image' ? aliases.get(url) ?? url : url)
      if (i >= 0) return '@' + label(kind) + (i + 1)
    }
    throw new Error(`提示词中的素材「${url.split('/').pop()}」尚未关联，请先在画布中选择参考素材。`)
  })
  return { prompt: text, hasReferences: !!(urls.length || videos.size || audios.size), extras: { ...slots, ...Object.fromEntries(arrays.map(key => [key, urls])),
    referenceImageUrls: urls, referenceImages: urls,
    ...(videos.size && { referenceVideoUrls: [...videos] }), ...(audios.size && { referenceAudioUrls: [...audios] }) } }
}
