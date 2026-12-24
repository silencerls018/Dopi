import { z } from 'zod'

export const GENERATION_TASK_TOOL = 'oxlyc_generation_task'
const id = z.string().min(1).max(100).regex(/^[a-zA-Z0-9-]+$/)
export const generationTaskRequest = z.object({
  action: z.enum(['status', 'check', 'deliver']),
  taskId: id.optional(),
  deliveryId: id.optional(),
  nodeId: z.string().trim().min(1).max(200).optional(),
}).strict().transform(({ action, taskId, deliveryId, nodeId }) => {
  if (taskId && deliveryId && taskId !== deliveryId) throw new Error('请只指定一个原任务编号。')
  const key = taskId ?? deliveryId
  if (!key && (action !== 'status' || !nodeId)) throw new Error('请提供 Dopi 回执的 taskId，或用 status 和 nodeId 查询原任务。')
  if (action === 'deliver' && !nodeId) throw new Error('补交时请同时指定原任务回执中的 nodeId。')
  return { action, taskId: key, nodeId }
})

export const generationTaskTool = {
  name: GENERATION_TASK_TOOL,
  method: 'generation.task',
  description: '仅处理当前画布已有的生成任务，不重新生成。status 查记录，check 只续查原订单一次并保存已完成结果，deliver 仅向原节点补交已保存结果。按返回的 actions 操作。补交须先核对 edit 范围。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['status', 'check', 'deliver'] },
    taskId: { type: 'string', description: 'Dopi 生成回执 taskId 或 delivery.id，不能用供应商订单号。' },
    deliveryId: { type: 'string', description: '兼容旧交付编号，与 taskId 二选一。' },
    nodeId: { type: 'string', description: 'status 可只传原节点 ID。deliver 必须同时传原任务编号和原节点 ID。' },
  }, required: ['action'], additionalProperties: false },
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, ...generationTaskRequest.parse(args) }),
} as const
