import { buildDramaCardReference, decodePromptMentionUrl, parseDramaCardReference } from './cardReference'
import type { DramaVideoAsset } from './videoAssetDirectory'
import { ShotReferenceError } from '../shotReferenceError'
import { describedAssetReferenceLine, isVideoVoiceReference, repeatedAssetCaption } from '../assetReferenceName'
import { sceneAnchorLocations, videoReferenceListRanges } from './sceneAnchorReference'
import { referenceFileKey, resolveCanvasCardImage, savedCardImageBinding, type CanvasCardScope } from './canvasCardImage'
import { parseOxlycLocalAssetUrl } from '../oxlycLocalAssetUrl'
import { followsDramaCard, resolveFollowedCardMedia } from './followCardReferences'

type Card = Pick<DramaVideoAsset, 'id' | 'name' | 'imageUrl' | 'imageVersionId' | 'sourceAssetId' | 'finalImageUrl'>
const marker = /@\[asset:([^\]]+)\]/g
const mediaLocation = /^(?:https?:\/\/|file:\/\/\/|oxlyc-local:\/\/asset\/)/i
type MediaKind = 'image' | 'audio' | 'video'

export function isVideoReferenceImageUrl(url: string) {
  return mediaLocation.test(url) && /\.(?:png|jpe?g|webp|gif|avif|bmp|tiff?)(?:[?#]|$)/i.test(url)
}

/** Native file mentions explicitly placed in the shot's reference list, in authored order. */
export function videoPromptReferenceMedia(prompt: string, knownKinds?: ReadonlyMap<string, MediaKind>) {
  const ranges = videoReferenceListRanges(prompt)
  const rows: { kind: MediaKind; url: string }[] = []
  if (!ranges.length) return rows
  const seen = new Set<string>()
  for (const token of prompt.matchAll(marker)) {
    if (!ranges.some(range => token.index >= range.start && token.index < range.end)) continue
    const url = decodePromptMentionUrl(token[1])
    if (seen.has(url) || parseDramaCardReference(url) || !mediaLocation.test(url)) continue
    const kind = knownKinds?.get(url) ?? (isVideoReferenceImageUrl(url) ? 'image' :
      /\.(?:mp3|wav|m4a|flac|aac|ogg|opus)(?:[?#]|$)/i.test(url) ? 'audio' :
      /\.(?:mp4|webm|mov|mkv|m4v|avi)(?:[?#]|$)/i.test(url) ? 'video' : undefined)
    if (kind) {
      rows.push({ kind, url })
      seen.add(url)
    }
  }
  return rows
}

export function hasVideoCardMentions(prompt: string) {
  return prompt.includes('@[asset:') && Array.from(prompt.matchAll(marker)).some(match => parseDramaCardReference(match[1]))
}

type TextBinding = { id: string; name: string; tag: string; nodeId?: string; canvasId?: string; imageUrl?: string }
type BoundMention = { start: number; end: number; label: string; rows: TextBinding[] }
const folded = (value: string) => value.trim().normalize('NFKC').toLowerCase()

/** Only saved names in the authored reference section can be projected into a media slot. */
function* boundVideoAssetMentions(prompt: string, bindings: unknown): Generator<BoundMention> {
  if (!Array.isArray(bindings) || !bindings.length) return
  const ranges = videoReferenceListRanges(prompt)
  if (!ranges.length) return
  const byName = new Map<string, TextBinding[]>()
  for (const binding of bindings) {
    if (!binding || typeof binding.id !== 'string' || typeof binding.name !== 'string' || typeof binding.tag !== 'string') continue
    for (const name of new Set([binding.name, binding.tag].map(folded).filter(Boolean))) {
      const group = byName.get(name) || []
      if (!group.some(row => row.id === binding.id && row.nodeId === binding.nodeId && row.canvasId === binding.canvasId && row.imageUrl === binding.imageUrl)) group.push(binding)
      byName.set(name, group)
    }
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length)
  for (const line of prompt.matchAll(/[^\r\n]+/gu)) {
    const text = line[0]
    const offset = line.index
    if (!ranges.some(range => offset >= range.start && offset < range.end)) continue
    const label = describedAssetReferenceLine.exec(text)?.[1]
    if (label) {
      const rows = byName.get(folded(label))
      const start = offset + text.indexOf('@')
      if (rows) yield { start, end: start + 1 + label.length, label, rows }
      continue
    }
    for (const token of text.matchAll(/@\[asset:[^\]]+\]|@/g)) {
      if (token[0] !== '@') continue
      const start = offset + token.index
      const tail = text.slice(token.index + 1)
      const name = names.find(n => folded(tail.slice(0, n.length)) === n &&
        (!tail[n.length] || /^[\s@，,。；;：:！？!?、]/u.test(tail[n.length]) || /^\.(?![\p{L}\p{N}_])/u.test(tail.slice(n.length))))
      if (name) yield { start, end: start + 1 + name.length, label: tail.slice(0, name.length), rows: byName.get(name)! }
    }
  }
}

export function hasBoundVideoAssetMentions(prompt: string, bindings: unknown) {
  return !boundVideoAssetMentions(prompt, bindings).next().done
}

export function needsVideoAssetDirectory(prompt: string, bindings: unknown) {
  if (sceneAnchorLocations(prompt).size) return true
  if (!Array.isArray(bindings) || !bindings.length) return false
  // Legacy references may be a physical chip, or a short role name only the library can disambiguate.
  return videoReferenceListRanges(prompt).some(range => prompt.slice(range.start, range.end).includes('@')) &&
    bindings.some(row => typeof row?.id === 'string')
}

function boundVideoFile(projectId: string, binding: TextBinding, canvas: CanvasCardScope) {
  const isNode = !!binding.nodeId && !!binding.canvasId && binding.id === 'node:' + binding.canvasId + ':' + binding.nodeId
  const owner = binding.canvasId === canvas.canvasId ? canvas : canvas.otherCanvases?.find(other => other.id === binding.canvasId)
  const node = owner?.nodes.find(row => row.id === binding.nodeId)
  const result = node?.result as { type?: string; url?: string } | undefined
  const type = result?.type ?? node?.kind
  const kind: MediaKind = type === 'audio' || type === 'video' ? type : 'image'
  const saved = savedCardImageBinding(projectId, binding.id, [binding])
  if (saved) return { name: binding.name, url: saved.imageUrl, kind }
  if (binding.imageUrl) throw new ShotReferenceError(`「${binding.name}」选定的文件不可用，请重新选择参考素材。`)
  if (!isNode && kind === 'image') return { name: binding.name, url: buildDramaCardReference(projectId, binding.id, binding.name), kind }
  const url = result?.url
  const usable = result?.type === kind && typeof url === 'string' && mediaLocation.test(url) && !parseDramaCardReference(url) &&
    (!url.startsWith('oxlyc-local:') || parseOxlycLocalAssetUrl(url)?.projectId === projectId)
  return { name: node?.title || binding.name, url: usable ? url : undefined, kind }
}

function boundMentionFile(projectId: string, prompt: string, match: BoundMention, canvas: CanvasCardScope) {
  const files = match.rows.map(binding => ({ ...boundVideoFile(projectId, binding, canvas), binding }))
  const prefix = prompt.slice(prompt.lastIndexOf('\n', match.start - 1) + 1, match.start)
  const voice = isVideoVoiceReference(prefix, match.label)
  const visual = files.filter(file => file.kind !== 'audio')
  const eligible = voice ? files.filter(file => file.kind === 'audio') : visual.length ? visual : files
  const file = eligible[0]
  if (eligible.length > 1) {
    const chosen = file.url && referenceFileKey(file.kind, file.url)
    if (!chosen || eligible.some(other => !other.url || referenceFileKey(other.kind, other.url) !== chosen)) {
      throw new ShotReferenceError(`「${match.label}」对应多个已绑定素材，请在视频节点中选择要使用的参考素材。`)
    }
  }
  return file
}

/** A materialized library card can retain its card ID when its canvas node is renamed. */
function rememberedCardImage(projectId: string, cardId: string, name: string, bindings: unknown, canvas: CanvasCardScope) {
  if (!Array.isArray(bindings)) return
  const matches = bindings.flatMap(binding => {
    if (binding?.id !== cardId || typeof binding.nodeId !== 'string' || !binding.canvasId) return []
    const local = binding.canvasId === canvas.canvasId
    const owner = local ? canvas : canvas.otherCanvases?.find(other => other.id === binding.canvasId)
    const node = owner?.nodes.find(row => row.id === binding.nodeId)
    if (!node || (node.meta?.dramaAssetId !== cardId && node.meta?.assetId !== cardId)) return []
    const file = resolveCanvasCardImage(projectId, node.title, { nodes: [node], targetId: local ? canvas.targetId : '',
      diagramUrls: canvas.diagramUrls })
    return file === undefined ? [] : [{ local, file }]
  })
  const eligible = matches.some(match => match.local) ? matches.filter(match => match.local) : matches
  const files = new Map(eligible.flatMap(match => match.file ? [[referenceFileKey('image', match.file), match.file] as const] : []))
  if (files.size > 1) throw new ShotReferenceError(`「${name}」对应多个已绑定图片，请在视频节点中选择参考图。`)
  if (files.size) return files.values().next().value
  if (eligible.some(match => match.local)) return null
}

function publishedCardImage(projectId: string, card?: Card) {
  if (!card?.imageUrl) return
  const url = card.imageUrl
  if (parseDramaCardReference(url) || !(/^https?:\/\//i.test(url) || url.startsWith('oxlyc-local://asset/' + encodeURIComponent(projectId) + '/'))) return
  return { name: card.name, url }
}

/** Some older logical mentions kept their manually chosen source on the occurrence rather than the card. */
function pinnedOccurrenceImage(projectId: string, cardId: string, name: string, choice: { canvasId?: string; nodeId?: string },
  canvas: CanvasCardScope) {
  const owner = choice.canvasId === canvas.canvasId ? canvas : canvas.otherCanvases?.find(other => other.id === choice.canvasId)
  const source = owner?.nodes.find(row => row.id === choice.nodeId)
  const result = source?.result as { type?: string; url?: string } | undefined
  const url = result?.url
  if (result?.type === 'image' && typeof url === 'string' && mediaLocation.test(url) && !parseDramaCardReference(url) &&
    (!url.startsWith('oxlyc-local:') || parseOxlycLocalAssetUrl(url)?.projectId === projectId)) return url
  const fixed = Array.isArray(canvas.videoAssetBindings)
    ? canvas.videoAssetBindings.filter(row => row?.nodeId === choice.nodeId && row?.canvasId === choice.canvasId) : []
  const stored = savedCardImageBinding(projectId, cardId, fixed)
  if (stored) return stored.imageUrl
  throw new ShotReferenceError('「' + name + '」固定的参考图已不可用，请在视频节点中重新选择。')
}

export function findVideoCardImage(projectId: string, value: string, cards: readonly Card[]) {
  const ref = parseDramaCardReference(value)
  if (!ref || !projectId || ref.projectId !== projectId) return
  return publishedCardImage(projectId, cards.find(row => row.id === ref.assetId) ?? cards.find(row => row.imageVersionId === ref.assetId))
}

/** Only real files occupy video reference slots. Unillustrated logical cards contribute their names. */
export function resolveVideoCardSubmission(projectId: string, prompt: string, cards: readonly Card[], referenceSectionOnly = false, canvas?: CanvasCardScope) {
  const images = new Map<string, string>()
  const mentions = new Set<string>()
  const chosenCardFiles = new Map<string, Set<string>>()
  const source = canvas?.nodes.find(row => row.id === canvas.targetId)
  let targetMeta = { ...source?.meta, ...canvas?.targetMeta }
  // Use the actual submitted text, which can differ from the saved node after a connected text edit.
  let replacements: ReadonlyMap<string, string> | undefined
  if (canvas && cards.length && needsVideoAssetDirectory(prompt, canvas.videoAssetBindings)) {
    const target = { kind: 'video', title: '', ...source, id: canvas.targetId, prompt,
      meta: { ...targetMeta, videoAssetBindings: canvas.videoAssetBindings } }
    const projection = resolveFollowedCardMedia(projectId, canvas.canvasId ?? '',
      { nodes: [...canvas.nodes.filter(row => row.id !== target.id), target], edges: canvas.edges ?? [] }, cards, target.id)
    prompt = projection.prompt
    replacements = projection.replacements
    targetMeta = projection.meta ?? targetMeta
  }
  const fixedOccurrences = Array.isArray(targetMeta.magicReferenceBindings)
    ? targetMeta.magicReferenceBindings.filter(row => row?.referencePolicy === 'pinned' && typeof row.nodeId === 'string') : []
  function resolveCard(value: string, bindings: unknown = canvas?.videoAssetBindings, ordinal?: number) {
    const ref = parseDramaCardReference(value)
    if (!ref) return
    if (!projectId || ref.projectId !== projectId) throw new ShotReferenceError(`参考资产「${ref.name}」不属于当前项目，请重新选择参考图。`)
    const current = cards.find(row => row.id === ref.assetId) ?? cards.find(row => row.imageVersionId === ref.assetId)
    const name = current?.name || ref.name
    const pinned = ref.assetId.includes(':image:') || current?.imageVersionId === ref.assetId
    const published = publishedCardImage(projectId, current)
    let local: string | null | undefined
    const occurrence = ordinal === undefined ? undefined : fixedOccurrences.find(row => row.url === value && row.ordinal === ordinal)
    if (!pinned && canvas && occurrence) {
      local = pinnedOccurrenceImage(projectId, ref.assetId, name, occurrence, canvas)
    } else if (!pinned && canvas && published && current?.finalImageUrl === published.url) {
      // The card ID identifies a finalized look. Only an actual choice on this shot takes precedence.
      const fixed = Array.isArray(bindings) ? bindings.filter(row => row && !followsDramaCard(row)) : []
      const connected = new Set(canvas.edges?.filter(edge => edge.target === canvas.targetId).map(edge => edge.source))
      local = savedCardImageBinding(projectId, ref.assetId, fixed)?.imageUrl ??
        rememberedCardImage(projectId, ref.assetId, name, fixed, canvas)
      if (local === undefined && connected.size) local = resolveCanvasCardImage(projectId, name, {
        ...canvas, nodes: canvas.nodes.filter(node => connected.has(node.id)), otherCanvases: undefined,
      })
    } else if (!pinned && canvas) {
      local = savedCardImageBinding(projectId, ref.assetId, bindings)?.imageUrl ??
        resolveCanvasCardImage(projectId, name, { ...canvas, otherCanvases: undefined })
      if (local === undefined) local = rememberedCardImage(projectId, ref.assetId, name, bindings, canvas)
      if (local === undefined && canvas.otherCanvases?.length) local = resolveCanvasCardImage(projectId, name, { ...canvas, nodes: [] })
    }
    const image = local === undefined ? published : local ? { name, url: local } : undefined
    if (pinned && !image) throw new ShotReferenceError(`为「${name}」选择的参考图版本已不可用，请重新选择参考图。`)
    if (image) {
      images.set(image.url, image.name)
      if (ordinal !== undefined) {
        const files = chosenCardFiles.get(value) ?? new Set<string>()
        files.add(image.url)
        chosenCardFiles.set(value, files)
      }
    }
    return { name, savedName: ref.name, url: image?.url }
  }
  function imageUrl(value: string): string | undefined {
    return replacements?.get(value) ?? fixedImageUrl(value)
  }
  // A separately chosen frame or style file can also appear in a card mention in the same shot.
  function fixedImageUrl(value: string): string | undefined {
    const chosen = chosenCardFiles.get(value)
    if (chosen?.size === 1) return chosen.values().next().value
    if (chosen && chosen.size > 1) throw new ShotReferenceError('同一资产在这条提示词中使用了不同版本，请为图片槽选择具体的文件。')
    const card = resolveCard(value)
    return card ? card.url : value || undefined
  }
  const boundKinds = new Map<string, MediaKind>()
  const ranges = videoReferenceListRanges(prompt)
  const tokens: ({ start: number; end: number; url: string } | BoundMention)[] = Array.from(prompt.matchAll(marker), match =>
    ({ start: match.index!, end: match.index! + match[0].length, url: decodePromptMentionUrl(match[1]) }))
  if (canvas) tokens.push(...boundVideoAssetMentions(prompt, canvas.videoAssetBindings))
  tokens.sort((a, b) => a.start - b.start)
  let resolvedPrompt = ''
  let from = 0
  const ordinals = new Map<string, number>()
  for (const token of tokens) {
    let ordinal: number | undefined
    if ('url' in token) {
      ordinal = ordinals.get(token.url) ?? 0
      ordinals.set(token.url, ordinal + 1)
    }
    if (token.start < from) continue
    const inSection = ranges.some(range => token.start >= range.start && token.start < range.end)
    if (referenceSectionOnly && !inSection) continue
    const file = 'rows' in token && canvas ? boundMentionFile(projectId, prompt, token, canvas) : undefined
    if ('rows' in token && !file) continue
    const raw = 'url' in token ? token.url : file?.url
    const card = raw ? resolveCard(raw, file ? [file.binding] : undefined, ordinal) : undefined
    const url = card ? card.url : raw
    resolvedPrompt += prompt.slice(from, token.start)
    from = token.end
    if (!url) {
      const name = card?.name ?? file?.name ?? ''
      resolvedPrompt += name
      const linePrefix = prompt.slice(prompt.lastIndexOf('\n', token.start - 1) + 1, token.start)
      if (inSection || !ranges.length && /^[ \t]*(?:[-*][ \t]+)?$/.test(linePrefix)) {
        const labels = [card?.savedName, 'label' in token ? token.label : undefined, name]
        from += Math.max(...labels.map(label => label ? repeatedAssetCaption(prompt.slice(from), label).length : 0))
      }
      continue
    }
    mentions.add(url)
    if (file) boundKinds.set(url, file.kind)
    if (!images.has(url) && (file ? file.kind === 'image' : isVideoReferenceImageUrl(url))) {
      images.set(url, file?.name ?? url.slice(url.lastIndexOf('/') + 1).split(/[?#]/)[0])
    }
    resolvedPrompt += '@[asset:' + encodeURIComponent(url) + ']'
  }
  const submitted = resolvedPrompt + prompt.slice(from)
  return { prompt: submitted, images, mentions, imageUrl, fixedImageUrl, media: videoPromptReferenceMedia(submitted, boundKinds) }
}
