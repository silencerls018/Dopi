import { z } from 'zod'

export const FIND_CANVAS_NODES_TOOL = 'oxlyc_find_canvas_nodes'
export const canvasTitleQuery = z.object({
  query: z.string().trim().min(1).max(500),
  offset: z.number().int().safe().nonnegative().default(0),
  limit: z.number().int().min(1).max(25).default(8),
}).strict()

export const findCanvasNodesTool = {
  name: FIND_CANVAS_NODES_TOOL,
  method: 'canvas.read',
  description: '按真实节点标题查找，返回匹配节点的 ID、标题、类型、分类和位置。忽略大小写，完整匹配优先，其次为含该文本的标题。重名全部保留，按 nextOffset 续查。未指定 targetCanvasId 时只查当前画布。要改提示词时用查到的 ID 读取原文和版本。',
  inputSchema: { type: 'object', properties: {
    projectId: { type: 'string' },
    query: { type: 'string', minLength: 1, maxLength: 500, description: '节点名称或其中一段文字' },
    targetCanvasId: { type: 'string', description: '可选，同一项目中已明确指定的目标画布 ID' },
    offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 25, default: 8 },
  }, required: ['query'], additionalProperties: false },
  build: ({ projectId, targetCanvasId, ...args }: Record<string, unknown>) => ({
    projectId, ...(targetCanvasId !== undefined && { targetCanvasId }), titleSearch: canvasTitleQuery.parse(args),
  }),
} as const
