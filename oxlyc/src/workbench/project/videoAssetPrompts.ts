import { getDesktopBridge } from '../../desktop/bridge'
import { VideoAssetReferenceError } from '../../../electron/shared/canvasPromptApply'
import { isCanvasVideoAsset, projectVideoAssetCatalog, sceneCharacterLooks, videoSceneMatchRank, videoSceneNumber, type VideoCatalogAsset } from './videoAssetCatalog'
import { useProjectCanvasStore } from './projectCanvasStore'
import { useCanvasComposerPreference } from '../generationCanvas/store/canvasComposerPreference'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { describedAssetReferenceLine, isVideoVoiceReference, videoAssetReferenceRange, videoAssetSectionHeader } from '../../../electron/shared/assetReferenceName'
import { buildDramaCardReference, decodePromptMentionUrl, parseDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { referenceFileKey } from '../../../electron/shared/drama/canvasCardImage'
import { parseOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { hasVideoCardMentions, isVideoReferenceImageUrl } from '../../../electron/shared/drama/videoCardSubmission'
import { encodeMention } from '../assets/promptMentions'

export type VideoAssetBinding = { id: string; name: string; tag: string; nodeId?: string; canvasId?: string; imageUrl?: string; replacesCardId?: string; referencePolicy?:'follow'|'pinned' }
type Input = { prompt: string; scene?: string; bindings?: unknown; pendingChoices?: unknown; projectId?: string }
type ResolutionMode = 'strict' | 'draft'
type ResolvedAsset = VideoCatalogAsset & { pinnedFile?: string }
export type PreparedVideoPrompt = { prompt: string; meta: { videoAssetBindings?: VideoAssetBinding[]; verifyVideoCardMentions?: true } }

const normalized = (s: string) => s.normalize('NFKC').toLowerCase().trim()
const boundary = /[\s@，,。；;：:！？!?、]/
const matchesId = (asset: VideoCatalogAsset, id: string) => asset.id === id || asset.imageVersionId === id

function repeatedLabel(tail: string, names: readonly string[]) {
  const space = /^[ \t]+/.exec(tail)?.[0]
  if (!space) return
  for (const name of names) {
    if (!name || !tail.startsWith(name, space.length)) continue
    const end = space.length + name.length
    if (!tail[end] || boundary.test(tail[end]) || tail.startsWith('参考音', end)) return { space, end }
  }
}

/** Resolve only the template's reference block. Dialogue and camera directions keep their original bytes. */
export function resolveVideoAssetPrompt(input: Input, assets: readonly VideoCatalogAsset[], canvasName: string, canvasId: string, mode: ResolutionMode = 'strict'): PreparedVideoPrompt {
  const range = videoAssetReferenceRange(input.prompt)
  const referenceText = range ? input.prompt.slice(range.start, range.end) : input.prompt
  if ((!range || !assets.length) && !hasVideoCardMentions(referenceText)) return { prompt: input.prompt, meta: {} }
  const prior = Array.isArray(input.bindings) ? input.bindings.filter((b): b is VideoAssetBinding =>
    !!b && typeof b.id === 'string' && typeof b.name === 'string' && typeof b.tag === 'string') : []
  const removedImages = new Set(Array.isArray(input.pendingChoices) ? input.pendingChoices.flatMap(row =>
    row?.mediaKind === 'image' && typeof row.name === 'string' ? [normalized(row.name)] : []) : [])
  const bindings: VideoAssetBinding[] = []
  let verifyVideoCardMentions = false
  const canvasScene = videoSceneNumber(canvasName)
  const sceneHint = input.scene || ''
  const requestedScene = videoSceneNumber(sceneHint)
  const namedScene = sceneHint && assets.some(asset => asset.sceneIds.some(id => normalized(id) === normalized(sceneHint)))
  const scene = requestedScene && !requestedScene.includes('-') && canvasScene?.includes('-')
    ? canvasScene.split('-')[0] + '-' + requestedScene : requestedScene || (namedScene ? sceneHint : canvasScene || canvasName)
  const scopeRank = (a: VideoCatalogAsset) => {
    const rank = videoSceneMatchRank(scene, a.sceneIds)
    return rank || (scene === (canvasScene || canvasName) && a.canvasIds.includes(canvasId) ? 1 : 0)
  }
  const roleCards = assets.flatMap(asset => asset.roleCard ?? [])
  const sameScene = scene === (canvasScene || canvasName)
  const sceneLooks = sceneCharacterLooks(roleCards, sameScene ? canvasId : '', scene)
  // A shot title can look like a scene number. Trust the actual destination first,
  // falling back to the script heading for multi-scene imports on a neutral board.
  const canvasRoles = (sameScene ? sceneLooks : sceneCharacterLooks(roleCards, canvasId, canvasName)).scopedRoles
  const scopedRoles = canvasRoles ?? sceneLooks.scopedRoles
  const autoConnect = useCanvasComposerPreference.getState().automaticReferences
  const spellings = new Set<string>()
  for (const a of assets) for (const n of [a.name, ...a.aliases]) if (n) spellings.add(n.replace(/^@/, ''))
  for (const b of prior) { spellings.add(b.name); spellings.add(b.tag) }
  const names = [...spellings].filter(Boolean).sort((a, b) => b.length - a.length)
  function templateCard(asset: VideoCatalogAsset) {
    const card = asset.templateCard
    if (input.projectId && card?.imageUrl && parseOxlycLocalAssetUrl(card.imageUrl)?.projectId === input.projectId) return card
  }
  function fileOf(asset: VideoCatalogAsset) {
    const url = asset.imageUrl
    if (input.projectId && url && isVideoReferenceImageUrl(url) &&
      (url.startsWith('oxlyc-local://asset/' + encodeURIComponent(input.projectId) + '/') || /^https?:\/\//iu.test(url) ||
        (!asset.libraryCard && asset.nodeId && /^file:\/\//iu.test(url)))) return url
  }
  function survivingFileOwner(binding: VideoAssetBinding) {
    const url = binding.imageUrl
    if (!input.projectId || !url || !isVideoReferenceImageUrl(url) || parseOxlycLocalAssetUrl(url)?.projectId !== input.projectId) return
    const key = referenceFileKey('image', url)
    const owners = assets.filter(asset => asset.category !== 'audio' && asset.imageUrl && referenceFileKey('image', asset.imageUrl) === key)
    const original = owners.find(asset => matchesId(asset, binding.id))
    if (original || binding.id.includes(':image:')) return original
    return owners.find(asset => isCanvasVideoAsset(asset, canvasId)) ?? owners[0]
  }
  function currentNamedNodes(tag: string, audio: boolean, forCardFile = false) {
    const word = normalized(tag)
    const local = assets.filter(asset => isCanvasVideoAsset(asset, canvasId) &&
      normalized(asset.name) === word && (asset.category === 'audio') === audio)
    const distinct = new Map<string, VideoCatalogAsset>()
    for (const asset of local) {
      const key = asset.imageUrl ? referenceFileKey(audio ? 'audio' : 'image', asset.imageUrl) : 'node:' + asset.nodeId
      if (!distinct.has(key)) distinct.set(key, asset)
    }
    const matches = [...distinct.values()]
    if (forCardFile && matches.some(asset => asset.imageUrl)) return matches.filter(asset => asset.imageUrl)
    return matches
  }
  function audioReference(prefix: string, tag: string) {
    if (/(?:参考图|图片参考|画面参考|角色参考|场景参考|道具参考|场景|布景|人物|角色|道具|图片)[ \t]*[：:]?[ \t]*$/u.test(prefix)) return false
    if (isVideoVoiceReference(prefix, tag)) return true
    const word = normalized(tag)
    const saved = prior.filter(b => [b.tag, b.name].some(name => normalized(name) === word))
    if (!saved.length && scopedRoles?.has(word)) return false
    const pinned = saved.length ? assets.filter(a => saved.some(b => matchesId(a, b.id))) : []
    const named = assets.filter(a => normalized(a.name) === word)
    const local = named.filter(a => isCanvasVideoAsset(a, canvasId))
    const pool = pinned.length ? pinned : local.length ? local : named.length ? named :
      assets.filter(a => a.aliases.some(alias => normalized(alias.replace(/^@/, '')) === word))
    return pool.length > 0 && pool.every(a => a.category === 'audio')
  }
  function resolve(tag: string, audio: boolean, selectedId?: string, replacesCardId?: string, chosen?: ResolvedAsset): ResolvedAsset | undefined {
    const word = normalized(tag)
    const saved = prior.filter(b => {
      if (selectedId) return b.id === selectedId
      if (![b.name, b.tag].some(t => normalized(t) === word)) return false
      const owner = assets.find(a => matchesId(a, b.id))
      return !owner || (owner.category === 'audio') === audio
    })
    const bound = selectedId ? [selectedId] : saved.map(b => b.id)
    const finals = !audio && !bound.length && !replacesCardId && !chosen && scopedRoles?.get(word)
    if (finals) {
      // A physical file chip would suppress automatic wiring on the destination
      // canvas. Leave the original name for the same matcher that handles typing.
      if (finals.size !== 1 || (canvasRoles && autoConnect)) return
      const card = roleCards.find(row => finals.has(row.id))
      if (!card) return
      chosen = { ...card, libraryCard: true }
    }
    const source = saved.length === 1 ? saved[0] : undefined
    if (input.projectId && source?.imageUrl?.startsWith('oxlyc-local:') && parseOxlycLocalAssetUrl(source.imageUrl)?.projectId !== input.projectId)
      throw new VideoAssetReferenceError('「' + tag + '」选定的文件不属于当前项目，请重新选择。', 'stale', tag)
    const pinnedNode = source?.nodeId && source.canvasId && source.id === 'node:' + source.canvasId + ':' + source.nodeId
    const kept = source && (source.imageUrl || source.nodeId && (source.canvasId === canvasId || pinnedNode)) && assets.find(a =>
      (a.category === 'audio') === audio && matchesId(a, source.id) && (!source.imageUrl || a.imageUrl === source.imageUrl) &&
      (!source.nodeId || a.nodeId === source.nodeId && a.canvasIds[0] === source.canvasId))
    const recovered = !chosen && !audio && !kept && source?.imageUrl ? survivingFileOwner(source) : undefined
    if (!chosen && source?.imageUrl && !kept && !recovered)
      throw new VideoAssetReferenceError('「' + tag + '」选定的画布图片已变更，请重新选择。', 'stale', tag)
    const pinned = selectedId || pinnedNode || saved.some(b => b.referencePolicy === 'pinned' || b.imageUrl || b.id.includes(':image:') || assets.some(a => a.imageVersionId === b.id))
    const otherStates = !bound.length && !audio ? sceneLooks.otherStates?.get(word) : undefined
    const local = chosen ? [chosen] : kept ? [kept] : recovered ? [recovered] : pinned ? [] :
      currentNamedNodes(tag, audio, !!replacesCardId).filter(a => !otherStates?.has(a.roleCard?.id ?? a.id))
    const looks = !local.length && !bound.length && !audio ? [...sceneLooks].find(([name]) => normalized(name) === word)?.[1] : undefined
    const named = local.length ? local : assets.filter(a => (a.category === 'audio') === audio &&
      (!looks || a.roleCard && looks.has(a.roleCard.id)) &&
      (bound.some(id => matchesId(a, id)) || [a.name, ...a.aliases].some(t => normalized(t.replace(/^@/, '')) === word)))
    // A bare scene name in a new shot must not pin an empty card assigned only to another scene.
    const candidates = bound.length || !videoSceneNumber(scene) ? named : named.filter(a =>
      a.nodeId || a.category !== 'scene' || !a.libraryCard || a.imageUrl || !a.sceneIds.length || scopeRank(a) > 0)
    if (named.length && !candidates.length && mode === 'strict')
      throw new VideoAssetReferenceError('「@' + tag + '」只匹配到其他场次的无图场景卡，请选择本场的参考图。', 'stale', tag)
    if (!local.length && bound.length && !candidates.some(a => bound.some(id => matchesId(a, id))))
      throw new VideoAssetReferenceError('素材引用「@' + tag + '」原先绑定的资产已移除，请重新选定。', 'stale', tag)
    if (!candidates.length) return undefined
    const rank = (a: VideoCatalogAsset) => (bound.some(id => matchesId(a, id)) ? 100 : 0) + scopeRank(a) * 4 + Number(normalized(a.name) === word)
    const best = Math.max(...candidates.map(rank))
    // An imported idle template may have an old, unrelated ID. Bind the approved card itself so
    // a later refresh can follow it without pretending its file came from the empty canvas node.
    const matches = (local.length ? local : candidates.filter(a => rank(a) === best)).map((asset): VideoCatalogAsset => {
      const card = !chosen && !pinned && isCanvasVideoAsset(asset, canvasId) && templateCard(asset)
      if (!card || replacesCardId && replacesCardId !== card.id ||
        saved.some(b => b.replacesCardId || b.id !== card.id && (b.referencePolicy || b.id !== asset.id))) return asset
      return { ...card, libraryCard: true }
    })
    if (local.length > 1 || looks && looks.size > 1 || new Set(matches.map(a => a.id + '\0' + a.name)).size > 1) {
      if (mode === 'draft' && !selectedId) return undefined
      if (local.length > 1) throw new VideoAssetReferenceError('素材引用「@' + tag + '」在本画布对应多个资产，请选择具体文件。', 'ambiguous', tag)
      const choices = looks && looks.size > 1 ? candidates : matches
      throw new VideoAssetReferenceError('素材引用「@' + tag + '」对应多个资产，请按场次选用目录里的准确名称：' + [...new Set(choices.map(a => a.name))].join('、'), 'ambiguous', tag)
    }
    const { name, nodeId, canvasIds } = matches[0]
    const pinnedFile = chosen?.pinnedFile ?? ((recovered || source?.imageUrl && source.imageUrl === matches[0].imageUrl) ? fileOf(matches[0]) : undefined)
    // Keep the original short role as the lookup key when the user opens the
    // manual picker later. This file follows the approved card until they pick one.
    const roleFile = finals ? fileOf(matches[0]) : undefined
    const imageUrl = pinnedFile ?? roleFile ?? (nodeId && canvasIds.includes(canvasId) ? fileOf(matches[0]) : undefined)
    const id = bound.find(key => matchesId(matches[0], key)) || matches[0].id
    const previous = source ?? prior.find(b => b.id === id && (b.tag === tag || b.name === tag))
    const original = previous?.tag ?? tag
    const originalCard = replacesCardId ?? previous?.replacesCardId
    if (!bindings.some(b => b.id === id && b.tag === original)) bindings.push({ id, name, tag: original,
      ...(roleFile ? { referencePolicy: 'follow' } : previous?.referencePolicy && { referencePolicy: previous.referencePolicy }),
      ...(nodeId && canvasIds[0] ? { nodeId, canvasId: canvasIds[0] } : {}), ...(imageUrl && { imageUrl }),
      ...(originalCard && imageUrl && { replacesCardId: originalCard }) })
    return pinnedFile ? { ...matches[0], pinnedFile } : matches[0]
  }

  function mention(asset: ResolvedAsset, cardId = asset.libraryCard ? asset.id : '') {
    const file = fileOf(asset)
    if (asset.pinnedFile) {
      if (cardId) verifyVideoCardMentions = true
      return encodeMention(asset.pinnedFile)
    }
    if (file && asset.nodeId && asset.canvasIds.includes(canvasId) && !asset.libraryCard) return encodeMention(file)
    if (!input.projectId || !cardId) return '@' + asset.name
    verifyVideoCardMentions = true
    return encodeMention(file || buildDramaCardReference(input.projectId, asset.imageVersionId || cardId, asset.name))
  }

  const block = referenceText.replace(/[^\r\n]+/g, line => {
    let out = '', last = 0, hasCharacter = false
    const declaredName = range && describedAssetReferenceLine.exec(line)?.[1]
    for (let i = line.indexOf('@'); i >= 0; i = line.indexOf('@', last)) {
      if (declaredName && last > 0) break
      out += line.slice(last, i)
      const tail = line.slice(i + 1)
      const chip = /^\[asset:([^\]]+)\]/.exec(tail)
      if (chip) {
        last = i + 1 + chip[0].length
        const card = parseDramaCardReference(chip[1])
        if (card) {
          if (card.projectId !== input.projectId) throw new VideoAssetReferenceError('素材引用「' + card.name + '」的项目归属不符，请重新从本项目选择。', 'stale', card.name)
          const replaced = prior.find(b => b.replacesCardId === card.assetId && b.imageUrl)
          const owner = replaced?.nodeId && assets.find(a => a.nodeId === replaced.nodeId && a.canvasIds[0] === replaced.canvasId && a.imageUrl === replaced.imageUrl)
          const recovered = replaced && !owner ? survivingFileOwner(replaced) : undefined
          const chosen = owner || (recovered && { ...recovered, pinnedFile: fileOf(recovered) })
          const entry = assets.find(a => matchesId(a, card.assetId))
          if (replaced && !chosen) throw new VideoAssetReferenceError('「' + card.name + '」选定的本画布图片已变更，请重新选择。', 'stale', card.name)
          const labelName = entry?.name || card.name
          const localNodes = !card.assetId.includes(':image:') && card.assetId !== entry?.imageVersionId ? currentNamedNodes(labelName, false) : []
          if (!chosen && localNodes.length && !localNodes.some(a => a.imageUrl || templateCard(a)?.id === card.assetId)) {
            out += '@' + chip[0]
            continue
          }
          const local = localNodes.length > 0
          if (!chosen && !local && !entry) {
            if (card.assetId.includes(':image:')) throw new VideoAssetReferenceError('项目目录中未找到「' + card.name + '」的指定图片版本，请重新选择。', 'stale', card.name)
            // Keep an authored logical card editable even when its directory entry is gone.
            // Submission can still use a canvas image or send the name as text.
            verifyVideoCardMentions = true
            for (const binding of prior) if ((binding.id === card.assetId || binding.replacesCardId === card.assetId) && !bindings.includes(binding)) {
              bindings.push(binding)
            }
            out += encodeMention(buildDramaCardReference(card.projectId, card.assetId, card.name))
            continue
          }
          const match = chosen ? resolve(replaced?.tag ?? chosen.name, false, chosen.id, card.assetId, chosen) :
            local ? resolve(labelName, false, undefined, card.assetId) : resolve(labelName, false, card.assetId)
          if (!match) { out += '@' + chip[0]; continue }
          out += mention(match, chosen || local ? undefined : card.assetId)
          if (match.category === 'character') hasCharacter = true
          const label = repeatedLabel(line.slice(last), [card.name, match.name, ...match.aliases])
          if (label) { out += label.space + match.name; last += label.end }
          continue
        }
        out += '@' + chip[0]
        // A saved chip pins its file. Keep its original asset identity when refreshing a linked node.
        const url = decodePromptMentionUrl(chip[1])
        const owners = assets.filter(a => a.imageUrl === url)
        const fileKey = referenceFileKey('image', url)
        const known = prior.filter(b => owners.some(a => matchesId(a, b.id)) || b.imageUrl && referenceFileKey('image', b.imageUrl) === fileKey)
        const choices = known.length <= 1 ? known : known.filter(b => repeatedLabel(line.slice(last), [b.name, b.tag]))
        const chosen = choices[0]
        const sameCard = chosen && choices.every(b => b.id === chosen.id) ? owners.filter(a => matchesId(a, chosen.id)) : []
        const media = sameCard.find(a => a.nodeId && a.nodeId === chosen.nodeId && a.canvasIds[0] === chosen.canvasId) || sameCard[0] ||
          (chosen?.imageUrl && referenceFileKey('image', chosen.imageUrl) === fileKey ? survivingFileOwner(chosen) : undefined)
        const match = media && resolve(chosen.name, media.category === 'audio', chosen.id, undefined, media)
        if (match) {
          if (match.libraryCard) verifyVideoCardMentions = true
          if (match.category === 'character') hasCharacter = true
          const label = repeatedLabel(line.slice(last), [chosen.name, chosen.tag])
          if (label) { out += label.space + match.name; last += label.end }
        }
        continue
      }
      if (!range) { out += '@'; last = i + 1; continue }
      const repeated = /^([^@\r\n，,。；;：:！？!?、]+?)[ \t]+\1(?=参考音|[\s，,。；;：:！？!?、]|$)/u.exec(tail)?.[1]
      const tag = declaredName || repeated || names.find(n => normalized(tail.slice(0, n.length)) === normalized(n) && (!tail[n.length] || boundary.test(tail[n.length]))) ||
        /^[^\s@，,。；;：:！？!?、]+/.exec(tail)?.[0] || ''
      last = i + 1 + tag.length
      if (!tag || ['分镜', '站位'].includes(tag)) { out += '@' + tag; continue }
      const audioClause = /参考音\s*$/.test(out)
      // Deleting an image restores its plain @name. A later assistant edit must not wire it back.
      if (removedImages.has(normalized(tag)) && !isVideoVoiceReference(out, tag)) { out += '@' + tag; continue }
      const audio = audioReference(out, tag)
      const match = resolve(tag, audio)
      if (!match) {
        const waitingForLook = !audio && scopedRoles?.has(normalized(tag))
        if (mode === 'draft' || waitingForLook) {
          if (waitingForLook) hasCharacter = true
          out += '@' + tag
          continue
        }
        if (audioClause && hasCharacter) {
          out = out.replace(/参考音\s*$/, '')
          continue
        }
        throw new VideoAssetReferenceError('素材引用「@' + tag + '」在项目资产目录中没有对应' + (audio ? '音频' : '资产') + '，请核对名称。', 'missing', tag)
      }
      out += mention(match)
      if (match.category === 'character') hasCharacter = true
      const label = repeatedLabel(line.slice(last), [tag])
      if (label) { out += label.space + match.name; last += label.end }
    }
    return out + line.slice(last)
  })
  return { prompt: range ? input.prompt.slice(0, range.start) + block + input.prompt.slice(range.end) : block,
    meta: verifyVideoCardMentions ? { videoAssetBindings: bindings, verifyVideoCardMentions: true } : { videoAssetBindings: bindings } }
}

export const hasVideoAssetSection = (text: string) => videoAssetSectionHeader.test(text) || hasVideoCardMentions(text)

export async function prepareVideoAssetPrompts(projectId: string, canvasId: string, items: readonly Input[], mode: ResolutionMode = 'strict', proposedNodes?: readonly GenerationCanvasNode[]): Promise<PreparedVideoPrompt[]> {
  if (!projectId || !items.some(item => hasVideoAssetSection(item.prompt))) return items.map(({prompt}) => ({ prompt, meta: {} }))
  const directory = getDesktopBridge()?.dramaAssets?.videoAssetDirectory?.(projectId)
  // New drafts can still use canvas assets while the project directory is unavailable.
  // Refreshing a pinned reference requires its directory to verify the original ID.
  const canUseCanvasAlone = mode === 'draft' && !items.some(item => Array.isArray(item.bindings) && item.bindings.length)
  const assets = await (canUseCanvasAlone ? directory?.catch(() => []) : directory) ?? []
  const entries = projectVideoAssetCatalog(projectId, canvasId, assets, proposedNodes)
  const canvas = useProjectCanvasStore.getState().canvases.find(c => c.id === canvasId)
  return items.map(item => resolveVideoAssetPrompt({ ...item, projectId }, entries, canvas?.name ?? '', canvasId, mode))
}
