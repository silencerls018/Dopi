import type { CanvasChatActivity, CanvasChatReference } from '../../../../electron/shared/canvasChat'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { getGroupDescendantNodeIds } from '../model/groupHierarchy'

export const FOCUS_CANVAS_CHAT_REFERENCE_EVENT = 'oxlyc-focus-generation-reference'
export const LEGACY_FOCUS_GENERATION_NODE_EVENT = 'oxlyc-focus-generation-node'
export type CanvasChatScope = { projectId: string; canvasId: string }
export const canvasReferenceKey = (reference: CanvasChatReference): string => JSON.stringify([reference.projectId, reference.canvasId, reference.kind, reference.id])
export const canvasReferenceHref = (reference: CanvasChatReference): string => `#canvas-reference/${encodeURIComponent(canvasReferenceKey(reference))}`

/** At ingestion, only a host-confirmed operation may report a node outside the turn's original canvas. */
export function isCrossCanvasNodeReceipt(activity: CanvasChatActivity, reference: CanvasChatReference): boolean {
  return !activity.kind && activity.status === 'done' && reference.kind === 'node'
    && (activity.toolName === 'oxlyc_set_node_prompt' || (activity.toolName === 'oxlyc_generate'
      && (activity.targetCanvasId ? activity.targetCanvasId === reference.canvasId : !!activity.blockingForVideoNodeId)))
}

type CanvasEntry = { id: string; name: string; snapshot: { nodes: readonly GenerationCanvasNode[]; groups?: readonly NodeGroup[] } }

export type ResolvedCanvasChatReference = {
  reference: CanvasChatReference
  label: string
  destinationCanvasName?: string
  unavailable?: '其他项目' | '其他画布' | '原画布已移除' | '素材已移除' | '分组已移除' | '分组为空'
  node?: GenerationCanvasNode
  group?: NodeGroup
  nodeIds: string[]
  categoryId?: string
}

/** IDs are always scoped. Never look up a same-name node as a fallback. */
export function resolveCanvasChatReference(reference: CanvasChatReference, scope: CanvasChatScope,
  nodes: readonly GenerationCanvasNode[], groups: readonly NodeGroup[]): ResolvedCanvasChatReference {
  const base = { reference, label: reference.label || (reference.kind === 'group' ? '画布分组' : '画布文件'), nodeIds: [] as string[] }
  if (!scope.projectId || reference.projectId !== scope.projectId) return { ...base, unavailable: '其他项目' }
  if (!scope.canvasId || reference.canvasId !== scope.canvasId) return { ...base, unavailable: '其他画布' }
  if (reference.kind === 'node') {
    const node = nodes.find(row => row.id === reference.id)
    return node ? { ...base, label: node.title || base.label, node, nodeIds: [node.id], categoryId: node.categoryId || 'shots' }
      : { ...base, unavailable: '素材已移除' }
  }
  const group = groups.find(row => row.id === reference.id)
  if (!group) return { ...base, unavailable: '分组已移除' }
  const descendants = new Set(getGroupDescendantNodeIds(group.id, groups))
  const nodeIds = nodes.filter(node => descendants.has(node.id) && (node.categoryId || 'shots') === group.categoryId).map(node => node.id)
  return { ...base, group, label: group.name || base.label, nodeIds, categoryId: group.categoryId,
    ...(!nodeIds.length ? { unavailable: '分组为空' as const } : {}) }
}

export function collapsedGroupsForReference(target: ResolvedCanvasChatReference, groups: readonly NodeGroup[]): string[] {
  const ids = new Set(target.nodeIds)
  return groups.filter(group => group.collapsed && group.categoryId === target.categoryId
    && getGroupDescendantNodeIds(group.id, groups).some(id => ids.has(id))).map(group => group.id)
}

export function uniqueCanvasReferences(references: readonly CanvasChatReference[]): CanvasChatReference[] {
  return [...new Map(references.map(reference => [canvasReferenceKey(reference), reference])).values()]
}

/** Keep chat snapshots stable through canvas drags/progress on unrelated nodes.
 * Position and selection are deliberately absent: clicking reads fresh state in the focus handler. */
export function createCanvasChatReferenceSelector(references: readonly CanvasChatReference[], scope: CanvasChatScope,
  canvases?: readonly CanvasEntry[]) {
  let previous: ResolvedCanvasChatReference[] = []
  let previousNodes: readonly GenerationCanvasNode[] | undefined
  let previousGroups: readonly NodeGroup[] | undefined
  return (state: { nodes: readonly GenerationCanvasNode[]; groups: readonly NodeGroup[] }): ResolvedCanvasChatReference[] => {
    // Scope and remote snapshots are fixed per selector. Chat updates preserve both graph arrays.
    if (!references.length || (state.nodes === previousNodes && state.groups === previousGroups)) return previous
    const next = references.map(reference => {
      if (canvases && reference.projectId === scope.projectId && reference.canvasId !== scope.canvasId) {
        const canvas = canvases.find(entry => entry.id === reference.canvasId)
        if (!canvas) return { ...resolveCanvasChatReference(reference, scope, [], []), unavailable: '原画布已移除' as const }
        return { ...resolveCanvasChatReference(reference, { ...scope, canvasId: canvas.id }, canvas.snapshot.nodes, canvas.snapshot.groups || []),
          destinationCanvasName: canvas.name || canvas.id }
      }
      return resolveCanvasChatReference(reference, scope, state.nodes, state.groups)
    })
    const same = next.length === previous.length && next.every((target, index) => {
      const old = previous[index]
      return target.label === old.label && target.unavailable === old.unavailable && target.categoryId === old.categoryId
        && target.destinationCanvasName === old.destinationCanvasName
        && target.node?.kind === old.node?.kind && target.node?.result === old.node?.result
        && target.node?.contentJson === old.node?.contentJson
        && target.node?.prompt === old.node?.prompt && target.node?.meta?.fileName === old.node?.meta?.fileName
        && target.node?.status === old.node?.status && Boolean(target.group) === Boolean(old.group)
        && target.nodeIds.length === old.nodeIds.length && target.nodeIds.every((id, i) => id === old.nodeIds[i])
    })
    if (!same) previous = next
    previousNodes = state.nodes
    previousGroups = state.groups
    return previous
  }
}

/** Check the destination again on click. Receiving/rendering a receipt never changes the active canvas. */
export function activateCanvasChatReference(target: ResolvedCanvasChatReference,
  project: { projectId: string; activeCanvasId: string; canvases: readonly CanvasEntry[] },
  switchCanvas: (id: string) => boolean, focus: (reference: CanvasChatReference, switched: boolean) => void): void {
  const { reference } = target
  if (target.unavailable || reference.projectId !== project.projectId) return
  const switched = project.activeCanvasId !== reference.canvasId
  if (switched) {
    if (!target.destinationCanvasName) return
    const canvas = project.canvases.find(entry => entry.id === reference.canvasId)
    if (!canvas || resolveCanvasChatReference(reference, { projectId: project.projectId, canvasId: canvas.id },
      canvas.snapshot.nodes, canvas.snapshot.groups || []).unavailable || !switchCanvas(canvas.id)) return
  }
  focus(reference, switched)
}

/** Only names belonging to recorded receipts can become links; ambiguous names stay text. */
export function canvasReferenceAliases(references: readonly ResolvedCanvasChatReference[]): Map<string, CanvasChatReference> {
  const entries = new Map<string, Map<string, CanvasChatReference>>()
  for (const { reference, label, node } of references) {
    const fileName = typeof node?.meta?.fileName === 'string' ? node.meta.fileName : ''
    for (const name of [reference.label, label, fileName]) {
      const alias = name?.trim()
      if (!alias || alias.length < 2) continue
      const matches = entries.get(alias) || new Map<string, CanvasChatReference>()
      matches.set(canvasReferenceKey(reference), reference)
      entries.set(alias, matches)
    }
  }
  return new Map([...entries].flatMap(([alias, matches]) => matches.size === 1 ? [[alias, [...matches.values()][0]] as const] : []))
}

type ReferenceTextPart = { text: string; reference?: CanvasChatReference }
export function splitCanvasReferenceText(text: string, aliases: ReadonlyMap<string, CanvasChatReference>): ReferenceTextPart[] {
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length)
  const parts: ReferenceTextPart[] = []
  let cursor = 0, plainStart = 0
  while (cursor < text.length) {
    const alias = names.find(name => {
      if (!text.startsWith(name, cursor)) return false
      const before = text[cursor - 1] || '', after = text[cursor + name.length] || ''
      // Don't link a substring of another filename or an external path.
      return !(/[A-Za-z0-9_./\\-]/.test(before) && /[A-Za-z0-9_./\\-]/.test(name[0]))
        && !(/[A-Za-z0-9_./\\-]/.test(after) && /[A-Za-z0-9_./\\-]/.test(name[name.length - 1]))
    })
    if (!alias) { cursor++; continue }
    if (cursor > plainStart) parts.push({ text: text.slice(plainStart, cursor) })
    parts.push({ text: alias, reference: aliases.get(alias) })
    cursor += alias.length; plainStart = cursor
  }
  if (plainStart < text.length) parts.push({ text: text.slice(plainStart) })
  return parts
}

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] }
export function canvasReferenceRemarkPlugin(aliases: ReadonlyMap<string, CanvasChatReference>) {
  return () => (tree: unknown) => {
    const visit = (node: MarkdownNode) => {
      if (!node.children || ['link', 'linkReference', 'code', 'html'].includes(node.type)) return
      node.children = node.children.flatMap(child => {
        if ((child.type === 'text' || child.type === 'inlineCode') && child.value) {
          const parts = child.type === 'inlineCode'
            ? [{ text: child.value, reference: aliases.get(child.value) }]
            : splitCanvasReferenceText(child.value, aliases)
          if (!parts.some(part => part.reference)) return [child]
          return parts.map(part => part.reference
            ? { type: 'link', url: canvasReferenceHref(part.reference), children: [{ type: 'text', value: part.text }] }
            : { type: child.type, value: part.text })
        }
        visit(child); return [child]
      })
    }
    visit(tree as MarkdownNode)
  }
}
