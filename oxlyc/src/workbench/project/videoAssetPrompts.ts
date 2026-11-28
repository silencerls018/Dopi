import { getDesktopBridge } from '../../desktop/bridge'
import { projectVideoAssetCatalog, sceneCharacterLooks, videoSceneMatchRank, videoSceneNumber, type VideoCatalogAsset } from './videoAssetCatalog'
import { useProjectCanvasStore } from './projectCanvasStore'
import { isVideoVoiceReference, videoAssetReferenceRange, videoAssetSectionHeader } from '../../../electron/shared/assetReferenceName'

export type VideoAssetBinding = { id: string; name: string; tag: string; nodeId?: string; canvasId?: string }
type Input = { prompt: string; scene?: string; bindings?: unknown }
type ResolutionMode = 'strict' | 'draft'
export type PreparedVideoPrompt = { prompt: string; meta: { videoAssetBindings?: VideoAssetBinding[] } }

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
  if (!range || !assets.length) return { prompt: input.prompt, meta: {} }
  const prior = Array.isArray(input.bindings) ? input.bindings.filter((b): b is VideoAssetBinding =>
    !!b && typeof b.id === 'string' && typeof b.name === 'string' && typeof b.tag === 'string') : []
  const bindings: VideoAssetBinding[] = []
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
  const sceneLooks = sceneCharacterLooks(assets.flatMap(asset => asset.roleCard ?? []),
    scene === (canvasScene || canvasName) ? canvasId : '', scene)
  const spellings = new Set<string>()
  for (const a of assets) for (const n of [a.name, ...a.aliases]) if (n) spellings.add(n.replace(/^@/, ''))
  for (const b of prior) { spellings.add(b.name); spellings.add(b.tag) }
  const names = [...spellings].filter(Boolean).sort((a, b) => b.length - a.length)
  function resolve(tag: string, audio: boolean, selectedId?: string) {
    const word = normalized(tag)
    const bound = selectedId ? [selectedId] : prior.filter(b => [b.name, b.tag].some(t => normalized(t) === word)).map(b => b.id)
    const looks = !bound.length && !audio ? [...sceneLooks].find(([name]) => normalized(name) === word)?.[1] : undefined
    const candidates = assets.filter(a => (a.category === 'audio') === audio &&
      (!looks || a.roleCard && looks.has(a.roleCard.id)) &&
      (bound.some(id => matchesId(a, id)) || [a.name, ...a.aliases].some(t => normalized(t.replace(/^@/, '')) === word)))
    if (bound.length && !candidates.some(a => bound.some(id => matchesId(a, id))))
      throw new Error('素材引用「@' + tag + '」原先绑定的资产已移除，请重新选定。')
    if (!candidates.length) return undefined
    const rank = (a: VideoCatalogAsset) => (bound.some(id => matchesId(a, id)) ? 100 : 0) + scopeRank(a) * 4 + Number(normalized(a.name) === word)
    const best = Math.max(...candidates.map(rank))
    const matches = candidates.filter(a => rank(a) === best)
    if (looks && looks.size > 1 || new Set(matches.map(a => a.id + '\0' + a.name)).size > 1) {
      if (mode === 'draft' && !bound.length) return undefined
      const choices = looks && looks.size > 1 ? candidates : matches
      throw new Error('素材引用「@' + tag + '」对应多个资产，请按场次选用目录里的准确名称：' + [...new Set(choices.map(a => a.name))].join('、'))
    }
    const { name, nodeId, canvasIds } = matches[0]
    const id = bound.find(key => matchesId(matches[0], key)) || matches[0].id
    const previous = prior.find(b => b.id === id && (b.tag === tag || b.name === tag))
    const original = previous?.tag ?? tag
    if (!bindings.some(b => b.id === id && b.tag === original)) bindings.push({ id, name, tag: original,
      ...(nodeId && canvasIds[0] ? { nodeId, canvasId: canvasIds[0] } : {}) })
    return matches[0]
  }

  const block = input.prompt.slice(range.start, range.end).replace(/[^\r\n]+/g, line => {
    let out = '', last = 0, hasCharacter = false
    for (let i = line.indexOf('@'); i >= 0; i = line.indexOf('@', last)) {
      out += line.slice(last, i)
      const tail = line.slice(i + 1)
      const chip = /^\[asset:([^\]]+)\]/.exec(tail)
      if (chip) {
        out += '@' + chip[0]
        last = i + 1 + chip[0].length
        // A saved chip pins its file. Keep its original asset identity when refreshing a linked node.
        let url = chip[1]
        try { url = decodeURIComponent(url) } catch { /* Older mentions can contain literal percent signs. */ }
        const owners = assets.filter(a => a.imageUrl === url)
        const known = prior.filter(b => owners.some(a => matchesId(a, b.id)))
        const choices = known.length <= 1 ? known : known.filter(b => repeatedLabel(line.slice(last), [b.name, b.tag]))
        const chosen = choices[0]
        const media = chosen && choices.every(b => b.id === chosen.id) && owners.find(a => matchesId(a, chosen.id))
        const match = media && resolve(chosen.name, media.category === 'audio', chosen.id)
        if (match) {
          if (match.category === 'character') hasCharacter = true
          const label = repeatedLabel(line.slice(last), [chosen.name, chosen.tag])
          if (label) { out += label.space + match.name; last += label.end }
        }
        continue
      }
      const repeated = /^([^@\r\n，,。；;：:！？!?、]+?)[ \t]+\1(?=参考音|[\s，,。；;：:！？!?、]|$)/u.exec(tail)?.[1]
      const tag = repeated || names.find(n => normalized(tail.slice(0, n.length)) === normalized(n) && (!tail[n.length] || boundary.test(tail[n.length]))) ||
        /^[^\s@，,。；;：:！？!?、]+/.exec(tail)?.[0] || ''
      last = i + 1 + tag.length
      if (!tag || ['分镜', '站位'].includes(tag)) { out += '@' + tag; continue }
      const audioClause = /参考音\s*$/.test(out)
      const audio = isVideoVoiceReference(out, tag) ||
        assets.some(a => a.category === 'audio' && normalized(a.name) === normalized(tag)) &&
        !assets.some(a => a.category !== 'audio' && normalized(a.name) === normalized(tag))
      const match = resolve(tag, audio)
      if (!match) {
        if (mode === 'draft') {
          out += '@' + tag
          continue
        }
        if (audioClause && hasCharacter) {
          out = out.replace(/参考音\s*$/, '')
          continue
        }
        throw new Error('素材引用「@' + tag + '」在项目资产目录中没有对应' + (audio ? '音频' : '资产') + '，请核对名称。')
      }
      out += '@' + match.name
      if (match.category === 'character') hasCharacter = true
      const label = repeatedLabel(line.slice(last), [tag])
      if (label) { out += label.space + match.name; last += label.end }
    }
    return out + line.slice(last)
  })
  return { prompt: input.prompt.slice(0, range.start) + block + input.prompt.slice(range.end), meta: { videoAssetBindings: bindings } }
}

export const hasVideoAssetSection = (text: string) => videoAssetSectionHeader.test(text)

export async function prepareVideoAssetPrompts(projectId: string, canvasId: string, items: readonly Input[], mode: ResolutionMode = 'strict'): Promise<PreparedVideoPrompt[]> {
  if (!projectId || !items.some(item => hasVideoAssetSection(item.prompt))) return items.map(({prompt}) => ({ prompt, meta: {} }))
  const directory = getDesktopBridge()?.dramaAssets?.videoAssetDirectory?.(projectId)
  // New drafts can still use canvas assets while the project directory is unavailable.
  // Refreshing a pinned reference requires its directory to verify the original ID.
  const canUseCanvasAlone = mode === 'draft' && !items.some(item => Array.isArray(item.bindings) && item.bindings.length)
  const assets = await (canUseCanvasAlone ? directory?.catch(() => []) : directory) ?? []
  const entries = projectVideoAssetCatalog(projectId, canvasId, assets)
  const canvas = useProjectCanvasStore.getState().canvases.find(c => c.id === canvasId)
  return items.map(item => resolveVideoAssetPrompt(item, entries, canvas?.name ?? '', canvasId, mode))
}
