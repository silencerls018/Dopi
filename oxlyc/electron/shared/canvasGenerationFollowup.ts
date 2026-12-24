// A local delivery handle, never the vendor order id, prompt, or source media.
export type GenerationPointer = { nodeId: string; taskId: string; canvasId: string; projectId: string }

export function generationPointer(input: unknown): GenerationPointer | undefined {
  if (!input || typeof input !== 'object') return
  const { nodeId, taskId, canvasId, projectId } = input as Record<string, unknown>
  if (typeof taskId !== 'string' || !/^generation-[a-z0-9-]{1,85}$/iu.test(taskId)) return
  const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\p{Cc}\\/]/u.test(id)
  if (valid(nodeId) && valid(canvasId) && valid(projectId)) return { nodeId, taskId, canvasId, projectId }
}

export function generationFollowup(message: string) {
  if (!message || message.length > 100) return
  const text = message.trim().replace(/[\s，,。!！?？]+/gu, '')
  if (/^(?:请|帮我|请帮我)?(?:查一下|查询|看看|查查|核对)(?:原|刚才的|上次的|这个)(?:生成|出图|视频)?(?:订单|任务|结果)$/u.test(text)) return 'status'
  if (/^(?:帮我|请|你|给我|看看|查查|查一下|查询|核对|下|现在|刚才|的|上次|这个|那|一|张|图片|视频|出图|生成|原|订单|任务|到底|还|当前)*(?:进度|状态|到哪了|怎么样了|完成了|结束了|好了吗|好了没|好了么|还要多久|要多久|成功了吗|生成了吗|出图了吗|出了吗|完成了吗|完成了没|有结果了吗|还在生成吗|进行到哪一步了)(?:吗|么|呢|了|如何|怎么样|了吗|了没)?$/u.test(text)) return 'status'
  if (/任务|订单|成图|结果|图片|视频|补交/u.test(text) &&
      /^(?:帮我|请|给我|继续|把|将|刚才|的|之前|那个|这张|原|上次|图片|视频|成图|生成|订单|任务|结果)*(?:找回|补交|恢复)(?:原|上次|刚才|图片|视频|成图|订单|任务|生成|的|结果|一下)*(?:到原节点|到画布上?)?$/u.test(text)) return 'recover'
}
