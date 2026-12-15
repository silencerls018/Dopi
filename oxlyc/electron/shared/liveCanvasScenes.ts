import { z } from 'zod'

const id = z.string().trim().min(1).max(200)
const name = z.string().trim().min(1).max(120)
export const liveSceneRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('switch'), canvasId: id }),
  z.object({ action: z.literal('create'), name }),
  z.object({ action: z.literal('rename'), canvasId: id, name }),
  z.object({ action: z.literal('delete'), canvasId: id }),
])

export const liveSceneTool = {
  name: 'oxlyc_manage_canvas_scenes', method: 'canvas.manageScenes',
  description: '管理 Dopi 当前打开项目的画布。list 列出场次名称、canvasId 和当前场次。switch 切换到指定场次。create 按名称创建并切换（已有同名场次则进入）。rename 同步重命名画布与素材目录。delete 由用户在 Dopi 中确认后移除画布，保留素材文件。',
  inputSchema: { type: 'object', properties: { projectId: { type: 'string' },
    action: { type: 'string', enum: ['list', 'switch', 'create', 'rename', 'delete'] },
    canvasId: { type: 'string' }, name: { type: 'string', minLength: 1, maxLength: 120 } },
    required: ['projectId', 'action'] },
  build: (args: Record<string, unknown>) => ({ projectId: args.projectId, request: liveSceneRequest.parse(args) }),
} as const
