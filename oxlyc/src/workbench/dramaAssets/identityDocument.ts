import { addIdentityRule, type IdentityRule } from './identity'
import type { LibraryDocument } from './librarySession'

export function changeLibraryIdentity(doc: LibraryDocument, rule: IdentityRule): LibraryDocument {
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
