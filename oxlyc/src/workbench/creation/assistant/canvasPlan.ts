import { canvasNodeText } from '../../../../electron/capabilityCore/canvasNodeText'
import { isShotNumberedNode, nextShotIndex } from '../../../../electron/shared/canvasNodeDefaults'
import {
  creationCanvasLimits as limits, creationCanvasRef, type CreationCanvasAction,
} from '../../../../electron/shared/creationAgent'
import {
  archetypeForNode, isManualConnectionPairSupported, resolveTargetModeForEdge, selectConnectionEdgeMode,
  validateReferenceEdge,
} from '../../generationCanvas/agent/referenceEdgeCapability'
import { reconcileAutomaticImageModes } from '../../generationCanvas/model/automaticImageMode'
import type { GenerationCanvasNode as Node, GenerationCanvasEdge as Edge } from '../../generationCanvas/model/generationCanvasTypes'
import { connectNodes, createGenerationNode } from '../../generationCanvas/model/graphOps'
import { withCategoryDefaultVisualTag } from '../../generationCanvas/model/nodeClassification'
import { applyArchetypeModeSwitch } from '../../generationCanvas/nodes/controls/archetypeMeta'
import { inheritVideoDurationFromTitle } from '../../generationCanvas/nodes/videoDurationFromTitle'
import { createNodeId } from '../../generationCanvas/store/canvasIds'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import { layoutCanvasDrafts, resolveCanvasDraft } from '../../generationCanvas/store/layoutCanvasDrafts'
import { scriptTextToTiptapContent } from '../scriptOutline'
import { canvasNodeLabel, canvasText as t } from './canvasLanguage'

type CreateAction = Extract<CreationCanvasAction, { type: 'create' }>
type Row = { title: string; detail: string }

function invalid(): never {
  throw new Error(t('画布操作无效，请重新描述需要的改动。', 'Invalid canvas actions. Describe the changes again.'))
}

function nodeLabel(node: Node) {
  return node.shotIndex ? t('镜 ', 'Shot ') + node.shotIndex + ' · ' + node.title : node.title
}

function checkFields(action: CreationCanvasAction, fields: string[]) {
  if (Object.keys(action).some(key => key !== 'type' && !fields.includes(key))) invalid()
}

function checkPrompt(prompt: string) {
  if (typeof prompt !== 'string' || prompt.length > limits.prompt || prompt.includes('\0')) invalid()
  if (prompt.includes('@[asset:')) {
    throw new Error(t('素材引用请在画布内编辑。', 'Edit media references directly on the canvas.'))
  }
}

function checkTarget(node: Node) {
  if (node.locked || ['queued', 'running', 'recoverable'].includes(node.status ?? '') ||
      node.runs?.some(run => run.status === 'queued' || run.status === 'running' || run.status === 'recoverable')) {
    throw new Error(t('节点已锁定或还有生成任务，暂时不能修改。', 'This node is locked or has a pending generation.'))
  }
}

function textDocument(text: string) {
  return { type: 'doc' as const, content: scriptTextToTiptapContent(text) }
}

function replaceContent(node: Node, prompt: string): Node {
  const before = canvasNodeText(node)
  if (!prompt.trim() || prompt === before) invalid()
  // Do not flatten formatting, embedded attachments or links to imported files. A text node's
  // document is its visible body; the separate prompt can hold a user-authored instruction.
  const plain = node.kind === 'text' && (!node.contentJson || !node.contentJson.content?.length ||
    JSON.stringify(node.contentJson.content) === JSON.stringify(textDocument(before).content))
  if ((!plain && node.kind !== 'image' && node.kind !== 'video') || before.includes('@[asset:') ||
      node.meta?.markdownLinkUrl || node.meta?.markdownPromptOptions || node.meta?.source === 'script-file') {
    throw new Error(t('请在画布内编辑此节点，以保留原有格式和引用。', 'Edit this node on the canvas to preserve formatting and references.'))
  }
  if (!plain) return { ...node, prompt }
  const keepInstruction = node.contentJson && before !== (node.prompt ?? '')
  return { ...node, ...(!keepInstruction && { prompt }), contentJson: textDocument(prompt) }
}

function createDraft(action: CreateAction, state: GenerationCanvasState, shotIndex: number): Node {
  checkFields(action, ['kind', 'title', 'prompt', 'ref'])
  const { kind, prompt, title } = action
  if (!['image', 'video', 'text'].includes(kind) || typeof title !== 'string' || !title.trim() ||
      title.length > limits.title || /[\r\n\0]/u.test(title)) invalid()
  checkPrompt(prompt)
  const { categoryId, executionDefaults, meta, size } = resolveCanvasDraft({ kind, prompt }, state.generationDefaults)
  const base = createGenerationNode({ id: createNodeId(kind), kind, title: title.trim(), prompt })
  const defaults = kind === 'image' ? withCategoryDefaultVisualTag(meta, categoryId)
    : inheritVideoDurationFromTitle(base, { ...meta }, executionDefaults, undefined)
  return {
    ...base, categoryId, meta: { createdAt: base.createdAt, ...defaults },
    ...(kind === 'text' && { contentJson: textDocument(prompt) }),
    ...(size && { size }),
    ...(isShotNumberedNode({ kind, categoryId, meta: defaults }) && { shotIndex }),
  }
}

function wouldCycle(edges: Edge[], source: string, target: string) {
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)!.push(edge.target)
  }
  const reached = new Set([target])
  for (const id of reached) {
    if (id === source) return true
    for (const next of outgoing.get(id) ?? []) reached.add(next)
  }
  return false
}

function connect(source: Node, target: Node, nodes: Map<string, Node>, edges: Edge[]) {
  checkTarget(target)
  const incoming = edges.filter(edge => edge.target === target.id)
  const mode = selectConnectionEdgeMode(source, target, incoming)
  if (!['image', 'video'].includes(target.kind) || !isManualConnectionPairSupported(source, target) ||
      !validateReferenceEdge(source, target, mode).ok) {
    throw new Error(t('当前节点或模型不支持这条连线。', 'These nodes or their models do not support this connection.'))
  }
  if (incoming.some(edge => edge.source === source.id) || wouldCycle(edges, source.id, target.id)) {
    throw new Error(t('这条连线重复或会形成循环。', 'This connection already exists or would form a cycle.'))
  }

  // Mirror manual connections, but derive modes only on private copies of the affected endpoints.
  const next = connectNodes(edges, source.id, target.id, mode)
  const inbound = [...incoming, next[next.length - 1]]
  const upstream = inbound.map(edge => nodes.get(edge.source)).filter((node): node is Node => !!node)
  const updated = { ...target }
  reconcileAutomaticImageModes([...upstream.map(node => ({ ...node })), updated], inbound)
  const nextMode = resolveTargetModeForEdge(source, updated, mode)
  const archetype = archetypeForNode(updated)
  if (nextMode && archetype) updated.meta = applyArchetypeModeSwitch(updated.meta ?? {}, archetype, nextMode)
  nodes.set(target.id, updated)
  return { edges: next, modeChanged: updated.meta !== target.meta }
}

/** Pure draft. Never pass model-supplied metadata, paths, run flags, IDs or coordinates to the store. */
export function planCanvasActions(state: GenerationCanvasState, actions: CreationCanvasAction[], visible: ReadonlySet<string>) {
  if (!Array.isArray(actions) || !actions.length || actions.length > limits.actions) invalid()
  const nodes = new Map(state.nodes.map(node => [node.id, node]))
  const aliases = new Map<string, string>()
  const added: string[] = []
  const edited = new Set<string>()
  const rows: Row[] = []
  let edges = state.edges
  let focus: string | undefined
  let shot = nextShotIndex(state.nodes)

  function resolve(id: string): Node {
    if (typeof id !== 'string' || !id.trim() || id.length > limits.id) invalid()
    const node = nodes.get(aliases.get(id) ?? id)
    if (!node || (!aliases.has(id) && !visible.has(id))) {
      throw new Error(t('请先读取当前画布，核对要操作的节点。', 'Read the current canvas and check the target node first.'))
    }
    return node
  }

  for (const action of actions) {
    if (!action || typeof action !== 'object') invalid()
    if (action.type === 'create') {
      const node = createDraft(action, state, shot)
      if (nodes.has(node.id) || aliases.has(node.id)) invalid()
      if (node.shotIndex !== undefined) shot++
      if (action.ref !== undefined) {
        const ref = action.ref
        if (typeof ref !== 'string' || !creationCanvasRef.test(ref) || nodes.has(ref) || ref === node.id || aliases.has(ref)) invalid()
        aliases.set(ref, node.id)
      }
      nodes.set(node.id, node)
      added.push(node.id)
      const label = canvasNodeLabel(action.kind)
      rows.push({ title: t('新建', 'Create ') + label + (node.title === label ? '' : ' · ' + node.title),
        detail: action.prompt || t('留空', 'Blank') })
    } else if (action.type === 'update') {
      checkFields(action, ['nodeId', 'prompt'])
      const node = resolve(action.nodeId)
      checkTarget(node)
      checkPrompt(action.prompt)
      if (edited.has(node.id) || added.includes(node.id)) invalid()
      nodes.set(node.id, replaceContent(node, action.prompt))
      edited.add(node.id)
      rows.push({ title: (node.kind === 'text' ? t('替换文本', 'Replace text') : t('替换提示词', 'Replace prompt')) +
        ' · ' + nodeLabel(node), detail: action.prompt })
    } else if (action.type === 'connect') {
      checkFields(action, ['source', 'target'])
      const source = resolve(action.source)
      const target = resolve(action.target)
      const link = connect(source, target, nodes, edges)
      edges = link.edges
      rows.push({ title: t('连接节点', 'Connect nodes'), detail: nodeLabel(source) + ' → ' + nodeLabel(target) +
        (link.modeChanged ? t(' · 自动调整目标参考模式', ' · Adjust target reference mode') : '') })
    } else if (action.type === 'focus') {
      checkFields(action, ['nodeId'])
      if (focus) invalid()
      const node = resolve(action.nodeId)
      focus = node.id
      rows.push({ title: t('在画布中定位', 'Show on canvas'), detail: nodeLabel(node) })
    } else invalid()
  }

  const drafts = added.map(id => nodes.get(id)!)
  const positions = layoutCanvasDrafts(drafts, state.nodes, { groups: state.groups, edges })
  drafts.forEach((node, index) => { node.position = positions[index] })
  // Keep only the affected records in pending chat turns, not a snapshot of every project node.
  const replacements = state.nodes.filter(node => nodes.get(node.id) !== node)
    .map(node => nodes.get(node.id)!)
  return { rows, focus, drafts, replacements, links: edges.slice(state.edges.length) }
}
