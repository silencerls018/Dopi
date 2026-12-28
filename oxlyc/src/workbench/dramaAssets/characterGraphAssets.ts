import { isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import { buildCharacterGroups } from './characterLooks'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset, DramaLibrary } from './model'

type Role = { key: string; name: string; type: string }
type Look = { asset: DramaAsset; sceneIds: Set<string> }
export type CharacterGraphAsset = {
  id: string; name: string; sceneIds: Set<string>; inLibrary: boolean
  hasFinal: boolean; finalImageUrl?: string; finalImageLabel?: string
  status: keyof typeof boardStatusNames; statusLabel: string
}

/** Use the wardrobe's ownership and merge/split decisions for graph portraits too. */
function roleLooks(library: DramaLibrary, raw: Record<string, unknown> | undefined, roles: Map<string, Role>) {
  const groups = buildCharacterGroups({ library, skillSource: raw && { raw } }, [])
  const result = new Map<string, Look[]>()
  const declared = [...roles.values()]
  for (const group of groups) {
    let key = group.key.startsWith('role:') ? group.key.slice(5) : ''
    if (!key) {
      // Old cards without a role key may carry only the family or the actor's
      // original name. Never assign a shared outfit or decide between namesakes.
      if (group.ambiguousRole) continue
      const matches = declared.filter(role => role.name === group.name)
      if (matches.length > 1) continue
      key = matches[0]?.key || group.key
    }
    if (!roles.has(key)) roles.set(key, { key, name: group.name, type: group.looks.some(look => look.asset.isLead) ? '主角' : '' })
    const looks = result.get(key) ?? []
    for (const { asset, episodes } of group.looks) {
      const sceneIds = asset.usages.length ? asset.usages.filter(use => !use.roleKey || use.roleKey === key).map(use => use.sceneId)
        : episodes.flatMap(item => item.scenes.map(scene => scene.id))
      looks.push({ asset, sceneIds: new Set(sceneIds) })
    }
    result.set(key, looks)
  }
  return result
}

export function graphAssetIndex(library: DramaLibrary | undefined, raw: Record<string, unknown> | undefined,
  roles: Map<string, Role>, document?: LibraryDocument | null) {
  const index = new Map<string, CharacterGraphAsset[]>()
  if (!library) return index
  const source = roleLooks(library, raw, roles)
  const savedRoles = new Map(document?.library.cast?.map(role => [role.key, role]))
  const isCurrentLibrary = document?.library === library
  const saved = document && !isCurrentLibrary ? roleLooks(document.library, document.skillSource?.raw, savedRoles) : undefined
  for (const [key, looks] of source) {
    const group = saved?.get(key) ?? []
    const sameRole = !savedRoles.has(key) || savedRoles.get(key)?.name === roles.get(key)?.name
    const matches = looks.map(({ asset, sceneIds }): CharacterGraphAsset => {
      // Drafts have their own cast and may reuse both an old role key and a
      // costume's generated ID. Match the actual role and an unambiguous card.
      const candidates = sameRole ? group.filter(look => look.asset.id === asset.id || look.asset.canonicalName === asset.canonicalName ||
        look.asset.referenceAliases?.includes(asset.canonicalName) || asset.referenceAliases?.includes(look.asset.canonicalName)) : []
      const live = isCurrentLibrary ? asset : candidates.length === 1 ? candidates[0].asset : undefined
      const saved = live && document?.generation[live.id]
      const record = saved && { ...saved,
        selected: saved.selected?.url?.trim() ? saved.selected : undefined,
        provisional: saved.provisional?.url?.trim() ? saved.provisional : undefined,
        history: (saved.history ?? []).filter(image => image?.url?.trim()),
      }
      const status = boardAssetStatus(live ?? asset, record)
      const finalImageUrl = status === 'identity' ? undefined : record?.selected?.url
      return { id: live?.id ?? asset.id, name: live?.name ?? asset.name, sceneIds, inLibrary: !!live,
        status, statusLabel: boardStatusNames[status],
        hasFinal: !!finalImageUrl, finalImageUrl, finalImageLabel: finalImageUrl ? isFinalDramaTurnaround(record) ? '正式三视图' : '定稿图' : undefined }
    })
    index.set(key, matches)
  }
  return index
}

const progressOrder: Readonly<Record<CharacterGraphAsset['status'], number>> = {
  running: 0, provisional: 1, review: 2, recoverable: 3, failed: 4, ready: 5, turnaround: 5, idle: 5, reference: 5, identity: 6,
}

export function portraitStatus(asset?: CharacterGraphAsset) {
  if (!asset) return '暂无造型资产'
  if (!asset.inLibrary) return '造型待入库'
  if (asset.hasFinal) return ['running', 'failed', 'recoverable'].includes(asset.status) ? '已定稿 · ' + asset.statusLabel : '已定稿'
  if (asset.status === 'review') return '有候选图 · 待定稿'
  if (asset.status === 'provisional') return '暂用图 · 待定稿'
  return asset.statusLabel
}

function portraitRank(asset: CharacterGraphAsset) {
  if (asset.hasFinal) return ['running', 'failed', 'recoverable'].includes(asset.status) ? 1 : 0
  return asset.inLibrary ? 2 + progressOrder[asset.status] : 8
}

/** Keep image and status on the same look. For equal progress use wardrobe order. */
export function characterGraphPortrait(assets: readonly CharacterGraphAsset[] | undefined, sceneId = '') {
  let best: CharacterGraphAsset | undefined
  for (const asset of assets ?? []) {
    if ((!sceneId || asset.sceneIds.has(sceneId)) && (!best || portraitRank(asset) < portraitRank(best))) best = asset
  }
  return best
}
