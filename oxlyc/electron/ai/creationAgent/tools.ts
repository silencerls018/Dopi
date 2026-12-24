import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import {
  creationCanvasLimits as limits, creationCanvasRef,
  type CreationAgentHandlers, type CreationAgentRequest, type CreationCanvasAction, type CreationCanvasSnapshot,
} from '../../shared/creationAgent'
import { referenceSchema, requestedScene, requestsCanvas } from './context'

const required = (max: number) => z.string().trim().min(1).max(max).refine(value => !value.includes('\0'))
const id = required(limits.id)
const querySchema = z.object({
  kind: z.enum(['summary', 'nodes']),
  nodeIds: z.array(id).min(1).max(12).optional(),
  search: required(limits.title).optional(),
}).strict()
const prompt = required(limits.prompt)
const actionsSchema = z.object({
  actions: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('create'), kind: z.enum(['text', 'image', 'video']),
      title: required(limits.title), prompt: z.string().max(limits.prompt).refine(value => !value.includes('\0')),
      ref: z.string().regex(creationCanvasRef).optional() }).strict(),
    z.object({ type: z.literal('update'), nodeId: id, prompt }).strict(),
    z.object({ type: z.literal('connect'), source: id, target: id }).strict(),
    z.object({ type: z.literal('focus'), nodeId: id }).strict(),
  ])).min(1).max(limits.actions),
}).strict()

function canvasData(snapshot: CreationCanvasSnapshot, query: z.infer<typeof querySchema>, seen: Set<string>) {
  const allowed = query.nodeIds ?? (query.kind === 'nodes' && !query.search ? snapshot.selectedNodeIds : undefined)
  const nodes = (snapshot.nodes ?? []).filter(node => !allowed || allowed.includes(node.id))
    .slice(0, query.kind === 'summary' ? 100 : 12)
    .map(node => {
      const key = id.parse(node.id)
      seen.add(key)
      return {
        id: key, kind: node.kind.slice(0, 64), title: node.title.slice(0, limits.title),
        locked: node.locked, status: node.status?.slice(0, 64), shotIndex: node.shotIndex,
        ...(query.kind === 'nodes' && node.prompt !== undefined ? {
          prompt: node.prompt.slice(0, limits.prompt), truncated: node.prompt.length > limits.prompt,
        } : {}),
      }
    })
  const { nodeCount, edgeCount } = snapshot
  const edges = snapshot.edges?.filter(edge => seen.has(edge.source) && seen.has(edge.target)).slice(0, 150)
    .map(({ source, target }) => ({ source, target }))
  const selectedNodeIds = snapshot.selectedNodeIds.filter(key => seen.has(key)).slice(0, 100)
  return { canvasName: snapshot.canvasName.slice(0, 200), nodeCount, edgeCount, selectedNodeIds, nodes, edges }
}

function validateTargets(actions: CreationCanvasAction[], seen: Set<string>) {
  const targets = new Set(seen)
  for (const action of actions) {
    if (action.type === 'create') {
      if (action.ref && targets.has(action.ref)) throw new Error('新节点引用重复，请重新生成预览')
      if (action.ref) targets.add(action.ref)
      continue
    }
    const ids = action.type === 'connect' ? [action.source, action.target] : [action.nodeId]
    if (ids.some(key => !targets.has(key))) throw new Error('预览包含本轮尚未读取的节点，请明确目标后重试')
  }
}

/** No tool can mutate the project. State belongs exclusively to this turn. */
export async function creationTools(input: CreationAgentRequest, handlers: CreationAgentHandlers) {
  const seen = new Set<string>()
  const canvas = !!handlers.queryCanvas && requestsCanvas(input)
  const source = requestedScene(input)
  let scene = handlers.readScene && source
  let reads = 0
  const sources: string[] = []

  function available() {
    const tools: ToolSet = {}
    if (scene) tools.read_scene = tool({
      description: '只读本轮指定的一场剧本。code 使用 ' + scene,
      parameters: z.object({ code: z.literal(scene) }).strict(),
    })
    if (canvas) {
      if (reads < 3) tools.read_canvas = tool({
        description: '读取当前画布。先用 summary 获取节点 ID、标题、镜号、选中项与连接，必要时用 nodes 和 nodeIds（最多 12 个）或 search 获取特定节点内容。只传 nodes 时仅返回选中节点。',
        parameters: querySchema,
      })
      tools.propose_canvas = tool({
        description: '仅提交一份画布预览，最多 12 个操作。create 创建草稿（prompt 也是文本节点正文），ref 用于后续连接。update 替换正文或提示词，connect 从 source 连到 target，focus 定位。已有节点必须使用本轮读到的真实 ID。只在用户明确要求操作画布时使用。',
        parameters: actionsSchema,
      })
    }
    return { tools, scene }
  }

  async function read(name: string, args: unknown) {
    let data: unknown
    handlers.onActivity?.('reading')
    if (name === 'read_scene' && scene && handlers.readScene && (args as { code: string }).code === scene) {
      const result = referenceSchema.safeParse(await handlers.readScene(scene))
      if (!result.success) throw new Error('无法引用这场剧本，请缩短引用或重新选择')
      data = result.data
      scene = undefined
    } else if (name === 'read_canvas' && canvas && handlers.queryCanvas && reads++ < 3) {
      const query = querySchema.parse(args)
      const snapshot = await handlers.queryCanvas(query)
      if (snapshot.canvasId !== input.canvasId) throw new Error('画布已切换，请在当前画布重试')
      data = canvasData(snapshot, query, seen)
    } else throw new Error('此轮未授权该项读取')
    sources.push(name + ' ' + JSON.stringify(data))
    if (sources.join('').length > 96_000) throw new Error('本轮引用资料过长，请缩小范围')
  }

  function propose(args: unknown) {
    if (!canvas) throw new Error('本轮未启用画布工具')
    const { actions } = actionsSchema.parse(args)
    validateTargets(actions, seen)
    handlers.onActivity?.('proposing')
    return { canvasId: input.canvasId, actions }
  }

  // A script-to-canvas command needs the named source before any proposal. Resolve it once
  // before the first model call, also for providers unable to issue a separate read call.
  if (canvas && source) {
    if (!handlers.readScene) throw new Error('请先引用指定场次或开启按需引用，再制作画布预览')
    await read('read_scene', { code: source })
  }
  return { available, sources, read, propose }
}
