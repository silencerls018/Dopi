import { z } from 'zod'

const extras = ['layout', 'promptSummary', 'edges', 'version'] as const
const token = '^[a-f0-9]{64}$'
const cursor = '^[a-f0-9]{64}\\.[1-9][0-9]{0,8}$'
const key = z.string().min(1).max(300)
const keyField = { type: 'string', minLength: 1, maxLength: 300 }

export const canvasContextQuery = z.object({
  selectedOnly: z.boolean().optional(),
  nodeIds: z.array(key).min(1).max(50).optional(),
  query: z.string().trim().min(1).max(500).optional(),
  kind: key.optional(),
  status: key.optional(),
  categoryId: key.optional(),
  groupId: key.optional(),
  locked: z.boolean().optional(),
  hasResult: z.boolean().optional(),
  hasGenerationTask: z.boolean().optional(),
  include: z.array(z.enum(extras)).max(extras.length).optional(),
  limit: z.number().int().min(1).max(50).default(12),
  cursor: z.string().regex(new RegExp(cursor)).optional(),
  since: z.string().regex(new RegExp(token)).optional(),
}).strict().refine(data => !(data.since && data.cursor), {
  path: ['cursor'], message: 'cursor 续页和 since 检查更新不能同时使用。',
})

export const canvasContextField = {
  type: 'object',
  description: '传 {} 读画布状态、选区和精简节点，多个条件取交集。revision 用于写入时的 ifRevision。不可与 nodeId 或旧分页参数混用。',
  additionalProperties: false,
  properties: {
    selectedOnly: { type: 'boolean', description: '只读选区。画布助手按发消息时的选区，外部客户端按前台实时选区。' },
    nodeIds: { type: 'array', items: keyField, minItems: 1, maxItems: 50, description: '按 ID 批量核对，未找到项见 missingNodeIds。' },
    query: { type: 'string', minLength: 1, maxLength: 500, description: '标题包含，忽略大小写，完全匹配优先。重名时核对选区或询问用户。' },
    kind: keyField, status: keyField, categoryId: keyField, groupId: keyField,
    locked: { type: 'boolean' }, hasResult: { type: 'boolean' },
    hasGenerationTask: { type: 'boolean', description: '按节点是否带助手生成记录引用筛选。丢失回执时用 true 定位原节点。这里只反映画布状态，不能据此判断订单是否扣费或重新生成。' },
    include: { type: 'array', items: { type: 'string', enum: extras }, maxItems: extras.length,
      description: '按需加位置尺寸、正文摘要、直接连线或正文版本。完整正文和素材依赖仍用 nodeId 读取。' },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 12 },
    cursor: { type: 'string', pattern: cursor, description: '同条件传 nextCursor 续读，画布或选区变化后从头查。' },
    since: { type: 'string', pattern: token, description: '同条件传 viewToken 检查更新，未变只返回 unchanged。不要同时传 cursor。' },
  },
}

export function buildCanvasReadArgs(a: Record<string, unknown>) {
  const target = { projectId: a.projectId, ...(a.targetCanvasId !== undefined && { targetCanvasId: a.targetCanvasId }) }
  if (a.context !== undefined) {
    const conflict = ['nodeId', 'promptOffset', 'version', 'edgeOffset', 'groupOffset', 'offset'].find(k => a[k] !== undefined)
    if (conflict) throw new Error('context 不支持同时传入 ' + conflict + '，请单独查询。')
    return { ...target, context: canvasContextQuery.parse(a.context) }
  }
  return {
    ...target, ...(a.nodeId !== undefined && { nodeId: a.nodeId }),
    ...(a.nodeId !== undefined && a.edgeOffset !== undefined && { edgeOffset: a.edgeOffset }),
  }
}
