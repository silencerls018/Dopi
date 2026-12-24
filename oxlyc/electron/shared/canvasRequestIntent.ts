import { z } from 'zod'
import { CanvasOperationRejected } from './canvasOperationRejected'
import { canvasEditTargets, pendingCanvasEditTargets } from './canvasEditTargets'

export const CANVAS_INTENT_TOOL = 'oxlyc_resolve_canvas_request'
export const CANVAS_INTENT_METHOD = 'canvas.resolveRequest'
const effects = ['layout', 'create', 'edit', 'connect', 'delete', 'generate', 'install', 'navigate'] as const
export type CanvasEffect = typeof effects[number]
const effectLabels: Record<CanvasEffect, string> = {
  layout: '整理布局', create: '新建内容', edit: '修改内容', connect: '调整连线', delete: '删除', generate: '生成媒体', install: '安装 Skill',
  navigate: '切换视图或选择节点',
}

const intent = z.object({
  userQuote: z.string().trim().min(1).max(500),
  target: z.string().trim().min(1).max(500),
  effects: z.array(z.enum(effects)).min(1).max(effects.length),
  nodeIds: z.array(z.string().min(1).max(200)).min(1).max(20000).optional(),
}).strict()
export type CanvasRequestIntent = z.infer<typeof intent>

export const canvasIntentTool = {
  name: CANVAS_INTENT_TOOL, method: CANVAS_INTENT_METHOD,
  description: '画布任务明确时，在首次操作前核对本轮将执行的动作及对象。仅在目标和交付方式已能确定时使用。仍有会改变结果的分歧时，直接用 oxlyc_ask_user 提问并等待。',
  inputSchema: { type: 'object', additionalProperties: false, properties: {
    projectId: { type: 'string' },
    userQuote: { type: 'string', description: '支持这项操作的本轮用户原话节选。简短续接可引用本轮答复，结合上文理解。' },
    target: { type: 'string', description: '用作品中的名称说明实际对象及范围。' },
    effects: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', enum: [...effects] },
      description: '仅列任务需要的动作。layout 排版分组，create 新建或复制，edit 修改或保存，connect 连线，delete 删除，generate 正式生成媒体，install 安装。仅切换分类、选中节点、调整视野时用 navigate，已核对的任务无需另加 navigate。' },
    nodeIds: { type: 'array', items: { type: 'string' }, description: '仅操作指定已有节点时传已核实的全部节点 ID。整画布、子项目、资产卡或需要后续新建节点的任务可省略。' },
  }, required: ['userQuote', 'target', 'effects'] },
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, ...intent.parse(args) }),
} as const

export function readCanvasRequestIntent(params: Record<string, unknown>, request: string, confirmed = false): CanvasRequestIntent {
  const plan = intent.parse({ userQuote: params.userQuote, target: params.target, effects: params.effects, nodeIds: params.nodeIds })
  const normalize = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim()
  if (!confirmed && !normalize(request).includes(normalize(plan.userQuote)))
    throw new CanvasOperationRejected('请从本轮用户消息逐字摘取一小段填入 userQuote。目标或交付方式仍不明确时，用 oxlyc_ask_user 给出具体选择。', 'quote_required')
  return plan
}

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => !!item && typeof item === 'object') : []
const row = (value: unknown): Row => value && typeof value === 'object' ? value as Row : {}
const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []

function editEffects(operation: Row): CanvasEffect[] {
  switch (operation.type) {
    case 'organize_by_category': case 'layout': case 'group': case 'ungroup': case 'rename_group': return ['layout']
    case 'duplicate': return ['create']
    case 'disconnect': return ['connect']
    case 'update': {
      const positioning = operation.position !== undefined || operation.size !== undefined
      const content = Object.keys(operation).some(key => !['type', 'nodeId', 'position', 'size'].includes(key))
      return positioning ? (content ? ['layout', 'edit'] : ['layout']) : ['edit']
    }
    default: return ['edit']
  }
}

export function canvasActionEffects(method: string, params: Row): CanvasEffect[] {
  const action = row(params.request).action ?? params.action
  switch (method) {
    case 'canvas.edit': return [...new Set(rows(params.operations).flatMap(editEffects))]
    case 'canvas.addNodes': case 'canvas.addAssetGroups': return ['create']
    case 'canvas.connect': return ['connect']
    case 'canvas.setPrompt': return ['edit']
    case 'canvas.deleteNodes': case 'canvas.deleteSubprojects': return ['delete']
    case 'generate': return ['generate']
    case 'generation.task': return params.action === 'deliver' ? ['edit'] : []
    case 'canvas.installSkill': return ['install']
    case 'canvas.control': {
      switch (params.action) {
        case 'get_view': case 'list_categories': return []
        case 'select': case 'switch_category': case 'set_view': case 'fit_view': return ['navigate']
        default: return ['edit']
      }
    }
    case 'canvas.scene': {
      if (action !== 'place') return []
      const request = row(params.request)
      return ids(request.nodeIds).length ? (rows(request.drafts).length ? ['layout', 'create'] : ['layout']) : ['create']
    }
    case 'drama.analysis': return params.action === 'start' || params.action === 'submit' || params.action === 'publish' ? ['edit'] : []
    case 'drama.rewritePrompts': return action === 'update_card' || action === 'submit' ? ['edit'] : []
    case 'scene.blocking': return action === 'place' ? ['create'] : action === 'save' || action === 'register' ? ['edit'] : []
    case 'models.list': case 'canvas.read': case 'canvas.videoAssetCatalog': case 'canvas.skill':
    case 'canvas.attachment': case 'canvas.ask': case CANVAS_INTENT_METHOD: return []
    default: return ['edit']
  }
}

/** Under a named-node plan, only calls whose actual destination can be checked may write. */
export function existingCanvasTargets(method: string, params: Row): string[] {
  switch (method) {
    case 'generation.task': case 'canvas.setPrompt': return ids([params.nodeId])
    case 'canvas.deleteNodes': return ids(params.nodeIds)
    case 'canvas.control': return params.action === 'select' ? ids(params.nodeIds) : []
    case 'canvas.connect': return rows(params.connections).flatMap(link => ids([link.source, link.target]))
    case 'canvas.edit': return canvasEditTargets(params, rows(params.operations))
    case 'canvas.scene': {
      const request = row(params.request)
      return [...ids(request.nodeIds), ...rows(request.drafts).map(draft =>
        typeof draft.blockingForVideoNodeId === 'string' ? draft.blockingForVideoNodeId : '')]
    }
    // The generation handler verifies that the image is the draft bound to this video.
    case 'generate': return [...ids([params.blockingForVideoNodeId ?? params.nodeId]), ...ids(row(params.assetReference).nodeIds)]
    default: return []
  }
}

export function assertReviewedCanvasEffects(plan: CanvasRequestIntent | undefined, method: string, params: Row): boolean {
  const needed = canvasActionEffects(method, params)
  if (!needed.length) return false
  // View controls can assist an already reviewed task. Their own grant never
  // authorizes graph edits, moving nodes, undo or redo.
  if (!plan || needed.some(effect => effect !== 'navigate' && !plan.effects.includes(effect)))
    throw new CanvasOperationRejected(`尚未核对本次操作（${needed.join('、')}）。请先用 ${CANVAS_INTENT_TOOL} 核对用户所要的结果、对象和范围。不能从对话或画布确定时，用 oxlyc_ask_user 列出具体选项并等待。本次操作未执行。`, 'review_required', plan)
  return true
}

export function assertReviewedCanvasTargets(plan: CanvasRequestIntent | undefined, targets: readonly string[]): void {
  if (!plan?.nodeIds) return
  const allowed = new Set(plan.nodeIds)
  if (!targets.length || targets.some(id => !allowed.has(id)))
    throw new CanvasOperationRejected('本次工具的目标超出了已核对的节点范围。请使用已核对的节点 ID。逐镜站位图填写对应的 blockingForVideoNodeId，新建独立草稿可用 oxlyc_add_nodes。', 'target_out_of_scope', plan)
}

export function assertReviewedCanvasAction(plan: CanvasRequestIntent | undefined, method: string, params: Row): void {
  if (!assertReviewedCanvasEffects(plan, method, params) || method === 'canvas.addNodes') return
  if (method === 'canvas.control' && canvasActionEffects(method, params).includes('navigate') && params.action !== 'select') return
  if (method === 'canvas.edit' && pendingCanvasEditTargets(params)) return
  assertReviewedCanvasTargets(plan, existingCanvasTargets(method, params))
}

export function canvasIntentConflict(plan: CanvasRequestIntent | undefined, needed: CanvasEffect[]) {
  const proposed = needed.map(effect => effectLabels[effect]).join('、')
  const target = plan?.target.slice(0, 90)
  const original = plan?.effects.map(effect => effectLabels[effect]).join('、')
  const differentAction = plan && needed.some(effect => !plan.effects.includes(effect))
  const prompt = differentAction ? `关于「${target}」，接下来是继续${original}，还是要另外${proposed}？`
    : target ? `接下来仍只处理「${target}」，还是重新选择作用范围？` : `在${proposed}之前，你希望先看方案，还是先选作用范围？`
  return { prompt, options: [
    plan ? { id: 'original', label: `继续${original}`, value: `继续原任务：只对「${target}」${original}。` }
      : { id: 'preview', label: '先看方案', value: `先在聊天列出${proposed}的具体方案，等我选择。` },
    differentAction ? { id: 'additional', label: `另外${proposed}`, value: `这次也需要对「${target}」${proposed}。` }
      : { id: 'targets', label: '重新选择作用范围', value: '请列出画布上实际可选的对象，让我指定这次的范围。' },
  ] }
}
