import { generationTaskRequest } from './generationTaskTool'

/** Local receipt only. The restricted generation.task method owns check and deliver. */
export const generationStatusTool = {
  name: 'oxlyc_generation_status',
  method: 'generation.status',
  description: '只读核对当前画布上的 Dopi 生成记录，传 taskId 或原 nodeId。不会请求供应商、补交或再扣费。超时后先查这里。',
  inputSchema: {
    type: 'object',
    properties: {
      projectId: { type: 'string', minLength: 1 },
      taskId: { type: 'string', description: 'Dopi 生成回执 taskId 或 delivery.id，非供应商订单号。' },
      nodeId: { type: 'string', description: '原节点 ID。与 taskId 同时传入时核对两者是否匹配。' },
    },
    required: ['projectId'],
    additionalProperties: false,
  },
  build: ({ projectId, ...values }: Record<string, unknown>) => {
    const { taskId, nodeId } = generationTaskRequest.parse({ ...values, action: 'status' })
    return { projectId, taskId, nodeId }
  },
} as const
