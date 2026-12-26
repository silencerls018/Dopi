import type { CanvasChatQuestion } from '../shared/canvasChat'
import type { findCanvasNodes } from './findCanvasNodes'

type Candidate = ReturnType<typeof findCanvasNodes>['nodes'][number]
type Matches = { title: string; canvasId: string; nodes: Candidate[]; more: boolean }
export type CanvasTargetChoice = Pick<CanvasChatQuestion, 'prompt' | 'options'> & { targetsByOption?: Map<string, string[]> }

/** A filtered page may reveal a tie, but it cannot disprove a previously seen one. */
export function updateCanvasTargetChoices(previous: Matches[] | undefined, params: Record<string, unknown>, result: unknown) {
  const search = (params.titleSearch ?? params.context) as { query?: string; offset?: number; cursor?: string } | undefined
  if (!search?.query || search.offset || search.cursor) return previous
  const matches = tiedCanvasTargets({ titleSearch: search }, result)
  if (params.context && !matches) return previous
  const canvasId = matches?.canvasId ?? params.targetCanvasId ?? params.expectedCanvasId
  const title = search.query.toLowerCase()
  const other = (previous ?? []).filter(group => group.canvasId !== canvasId || group.title.toLowerCase() !== title)
  return matches ? [...other.slice(-15), matches] : other
}

/** Only host search receipts supply names and IDs for automatic target questions. */
export function tiedCanvasTargets(params: Record<string, unknown>, result: unknown): Matches | undefined {
  const query = params.titleSearch as { query?: string; offset?: number } | undefined
  if (!query?.query || query.offset || !result || typeof result !== 'object') return
  const found = result as Partial<ReturnType<typeof findCanvasNodes>> & { targetCanvasId?: string }
  if (!found.targetCanvasId || !found.exactCount || found.exactCount < 2 || !Array.isArray(found.nodes)) return
  const title = query.query.toLowerCase()
  const exact = found.nodes.slice(0, found.exactCount).filter(node => node.title.toLowerCase() === title)
  if (exact.length < 2) return
  return { title: exact[0].title, canvasId: found.targetCanvasId, nodes: exact.slice(0, 6), more: found.exactCount > Math.min(6, exact.length) }
}

export function tiedCanvasTargetQuestion(matches: Matches[], canvasId: string, target: string, request: string, ids: string[]): CanvasTargetChoice | undefined {
  if (!ids.length) return
  const group = matches.find(match => {
    if (match.canvasId !== canvasId) return false
    const targeted = match.nodes.filter(node => ids.includes(node.id))
    if (targeted.length !== 1) return false
    const named = match.nodes.filter(node => request.includes(node.id))
    return named.length ? !named.some(node => node.id === targeted[0].id) : match.title === target
  })
  if (!group) return
  const kinds: Record<string, string> = { image: '图片', video: '视频', text: '文本', audio: '音频', shot: '镜头', scene: '场景', character: '角色' }
  const candidates = group.nodes.slice(0, group.more ? 5 : 6)
  const labels = candidates.map(node => `${kinds[node.kind] ?? node.kind} · (${node.position.x}, ${node.position.y})`)
  const targetsByOption = new Map<string, string[]>()
  const options = candidates.map((node, index) => {
    const id = 'node-' + index
    const label = labels.indexOf(labels[index]) === labels.lastIndexOf(labels[index]) ? labels[index] : labels[index] + ' · ' + node.id.slice(-8)
    targetsByOption.set(id, ids.map(targetId => group.nodes.some(peer => peer.id === targetId) ? node.id : targetId))
    return { id, label, value: `继续原来的操作，目标是「${group.title}」中的${label}，节点 ID 为 ${node.id}。` }
  })
  if (group.more) options.push({ id: 'narrow', label: '查看其余同名节点', value: `继续查找「${group.title}」的其余同名节点，让我选择。` })
  return { prompt: `画布上有多个「${group.title.slice(0, 160)}」，这次要操作哪个？`, options, targetsByOption }
}
