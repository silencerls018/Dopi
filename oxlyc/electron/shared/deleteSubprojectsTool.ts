import { z } from 'zod'

export const DELETE_SUBPROJECTS_TOOL = 'oxlyc_delete_subprojects'
export const deleteSubprojectIds = z.array(z.string().trim().min(1).max(200)).min(1).max(500)
  .refine(ids => new Set(ids).size === ids.length, '请勿重复指定子项目')

export const deleteSubprojectsTool = {
  name: DELETE_SUBPROJECTS_TOOL,
  description: '按 ID 从当前项目批量移除子项目画布及其中节点，保留硬盘素材文件。先从 oxlyc_scene_canvas list 核对用户指定的画布 ID。应用列出实际场次和节点数，用户一次确认后执行。至少保留一个画布。',
  inputSchema: { type: 'object', properties: { projectId: { type: 'string' },
    canvasIds: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'string' } } },
    required: ['canvasIds'], additionalProperties: false },
  method: 'canvas.deleteSubprojects',
  build: (args: Record<string, unknown>) => ({ projectId: args.projectId, canvasIds: deleteSubprojectIds.parse(args.canvasIds) }),
} as const
