import { z } from 'zod'

export const SCENE_CANVAS_TOOL = 'oxlyc_scene_canvas'

const id = z.string().trim().min(1).max(200)
const draft = z.object({
  key: id, title: z.string().trim().min(1).max(300), prompt: z.string().min(1).max(100000),
  modelKey: id.optional(), params: z.record(z.union([z.string(), z.number().finite(), z.boolean()])).optional(),
  references: z.array(z.string().min(1)).max(100).optional(),
}).strict()
export const sceneCanvasRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), scene: id.optional(), offset: z.number().int().nonnegative().optional() }).strict(),
  z.object({ action: z.literal('place'), scene: id, nodeIds: z.array(id).max(500).optional(), drafts: z.array(draft).max(100).optional() }).strict(),
])
export type SceneCanvasRequest = z.infer<typeof sceneCanvasRequest>

export const sceneCanvasTool = {
  name: SCENE_CANVAS_TOOL,
  description: '管理当前项目的独立场次画布。list 列场次，指定 scene 列出该场节点。place 复用或创建指定场次，不切换当前画布。用 nodeIds 移入当前画布的已有节点，用 drafts 在目标场直接建视频草稿；均省略时只建场次。每次处理一个场次。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'place'] }, projectId: { type: 'string' },
    scene: { type: 'string', description: '已有画布的名称或 ID，新场次用名称，如 1-3。' },
    offset: { type: 'integer', minimum: 0 },
    nodeIds: { type: 'array', items: { type: 'string' }, description: '要从当前场次移入的真实节点 ID；同场相连节点一起提交。' },
    drafts: { type: 'array', items: { type: 'object', properties: {
      key: { type: 'string', description: '场内稳定镜头键，重试沿用同一个键以复用原节点。' },
      title: { type: 'string' }, prompt: { type: 'string' }, modelKey: { type: 'string' },
      params: { type: 'object', additionalProperties: true }, references: { type: 'array', items: { type: 'string' } },
    }, required: ['key', 'title', 'prompt'], additionalProperties: false } },
  }, required: ['action'], additionalProperties: false },
  method: 'canvas.scene',
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, request: sceneCanvasRequest.parse(args) }),
} as const
