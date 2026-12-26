// Older versions intercepted these messages before calling the provider.
// Restore their actual question format even after new conversations stop creating it.
export function legacyPromptSourceThread(agent, request, nodes = []) {
  const canvasId = 'canvas-one'
  const options = [{ id: 'library', label: '全剧资产库的资产提示词', value: '请用全剧资产库里对应资产卡的原提示词。' }]
  for (const [id, title] of nodes) {
    options.push({ id: 'node:' + id, label: '视频节点 · ' + title, value: '请用画布节点「' + title + '」的原提示词。' })
  }
  if (!nodes.length) options.push({ id: 'canvas', label: '画布节点的提示词', value: '请在画布上定位我要改词的节点。' })
  const question = { id: 'source', originCanvasId: canvasId, directionCanvasId: canvasId, promptTarget: true,
    prompt: '你想改哪一处的提示词？', options }
  const messages = [
    { id: 'edit', role: 'user', content: request, canvasRequest: { canvasId } },
    { id: 'picker', role: 'assistant', status: 'done', content: '请选一下要调整的原提示词。',
      canvasActivity: [{ id: 'choose', kind: 'question', toolName: 'canvas.feedback', label: '确认原提示词来源', status: 'done', question }] },
  ]
  const role = agent === 'hermes' ? 'canvas-assistant' : 'canvas-native-workbuddy:' + canvasId
  const thread = { id: 'source-thread', title: '提示词来源', createdAt: 100, updatedAt: 200, messages }
  return { v: 3, roles: { [role]: { generation: { activeId: thread.id, threads: [thread] } } } }
}
