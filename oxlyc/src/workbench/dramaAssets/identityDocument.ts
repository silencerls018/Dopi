import { addIdentityRule, type IdentityRule } from './identity'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset, DramaLibrary } from './model'

export function identityCandidates(doc: LibraryDocument, source: DramaAsset) {
  const ids = new Set(source.identityReview?.candidateIds)
  return doc.library.assets.filter(a => ids.has(a.id) && a.id !== source.id && a.category === source.category &&
    !a.archived && !a.userDeleted && !a.identityReview)
}

/** Map only this look unless it is the last active card for the incoming role. */
function alignReviewedRole(library: DramaLibrary, source: DramaAsset, target: DramaAsset): DramaLibrary {
  if (source.category !== 'character' || source.subjectId === target.subjectId ||
      !source.subjectId.startsWith('role:') || !target.subjectId.startsWith('role:')) return library
  const oldKey = source.subjectId.slice(5), key = target.subjectId.slice(5)
  const retained = library.cast?.find(role => role.key === key)
  const roleName = retained?.name || target.usages.find(u => u.roleKey === key)?.roleName || target.subject
  const hasOtherLooks = library.assets.some(a => a !== source && !a.archived && a.category === 'character' && a.subjectId === source.subjectId)
  const assets = library.assets.map(a => {
    if (a !== source && (hasOtherLooks || a.archived || !a.usages.some(u => u.roleKey === oldKey))) return a
    const usages = a.usages.map(u => u.roleKey === oldKey ? { ...u, roleKey: key, roleName } : u)
    return a === source ? { ...a, subjectId: target.subjectId, usages } : { ...a, usages }
  })
  if (hasOtherLooks) return { ...library, assets }
  const cast = library.cast?.flatMap(role => role.key !== oldKey ? [role] : retained ? [] : [{ ...role, key, name: roleName }])
  const relations = library.characterRelations?.map(r => ({
    ...r, from: r.from === oldKey ? key : r.from, to: r.to === oldKey ? key : r.to,
  })).filter(r => r.from !== r.to)
  const characterRelations = relations && [...new Map(relations.map(r => [JSON.stringify(r), r])).values()]
  return { ...library, assets, cast, characterRelations }
}

/** Resolve just the reviewed incoming card. Keeping it separate also works after all candidates were removed. */
export function resolveLibraryIdentityReview(doc: LibraryDocument, id: string, targetId?: string): LibraryDocument {
  const source = doc.library.assets.find(a => a.id === id && !a.archived && !a.userDeleted)
  if (!source?.identityReview) throw new Error('待核对的卡已变化，请重新选择')
  const candidates = identityCandidates(doc, source)
  const target = candidates.find(a => a.id === targetId)
  if (targetId !== undefined && !target) throw new Error('保留的卡已变化，请重新核对')
  const resolved = { ...source }
  delete resolved.identityReview
  const assets = doc.library.assets.map(a => a === source ? resolved : a)
  const next = { ...doc, library: { ...doc.library, assets } }
  if (target) {
    const library = alignReviewedRole(next.library, resolved, target)
    return changeLibraryIdentity({ ...next, library }, { kind: 'merge', sourceId: id, targetId: target.id })
  }
  return candidates.reduce((current, candidate) =>
    changeLibraryIdentity(current, { kind: 'separate', sourceId: id, targetId: candidate.id }), next)
}

export function changeLibraryIdentity(doc: LibraryDocument, rule: IdentityRule): LibraryDocument {
  if (doc.library.assets.some(a => (a.id === rule.sourceId || a.id === rule.targetId) && a.identityReview))
    throw new Error('请先核对这张卡的身份')
  const generation = doc.generation
  if (rule.kind !== 'separate' && [rule.sourceId, rule.targetId].some(id => {
    const status = generation[id]?.status
    return status === 'running' || status === 'recoverable'
  })) throw new Error('当前资产仍有待接收的制作结果，请先完成或找回任务')
  const library = addIdentityRule(doc.library, rule)
  if (rule.kind !== 'merge') return { ...doc, library }
  const original = generation[rule.sourceId]
  const target = generation[rule.targetId]
  const candidates = [target?.provisional, target?.selected, ...(target?.history ?? []), original?.provisional, original?.selected, ...(original?.history ?? [])]
  const history = [...new Map(candidates.filter(x => !!x).map(x => [JSON.stringify([x!.projectId, x!.mediaKey]), x!])).values()]
  if (!history.length) return { ...doc, library }
  const selected = target?.selected || original?.selected
  const provisional = target?.provisional || (!target?.selected ? original?.provisional : undefined)
  const writingByImage = original?.writingByImage || target?.writingByImage
    ? { ...original?.writingByImage, ...target?.writingByImage } : undefined
  const turnaroundSources = original?.turnaroundSources || target?.turnaroundSources
    ? { ...original?.turnaroundSources, ...target?.turnaroundSources } : undefined
  const sourcesByImage = original?.sourcesByImage || target?.sourcesByImage
    ? { ...original?.sourcesByImage, ...target?.sourcesByImage } : undefined
  const editedPrompts = original?.editedPrompts || target?.editedPrompts
    ? { ...original?.editedPrompts, ...target?.editedPrompts } : undefined
  return {
    ...doc, library,
    generation: { ...generation, [rule.targetId]: { ...target, status: selected ? 'ready' : provisional ? 'review' : 'idle', history, selected, provisional, writingByImage, sourcesByImage, turnaroundSources, editedPrompts } },
  }
}
