const INTENT_LABEL: Record<string, string> = { image: '一张画面', video: '一段视频', audio: '一段音频', text: '一段文本' }

/** 人话花费提示（给确认对话框看）：产物类型 + 模型 + 提示词截断。不显金额（守卫不依赖金额）。 */
export function describeSpend(args: Record<string, unknown>): string {
  const count = (args.params as Record<string, unknown> | undefined)?.count
  const what = typeof count === 'number' && count > 1 ? count + ' 份素材' : INTENT_LABEL[String(args?.intent || '')] || '一个素材'
  const model = [args?.vendor, args?.modelKey].filter(Boolean).join(' · ') || '默认模型'
  const promptStr = typeof args?.prompt === 'string' ? args.prompt : ''
  const prompt = promptStr.trim() ? `「${promptStr.trim().slice(0, 50)}${promptStr.length > 50 ? '…' : ''}」` : ''
  const destination = args.nodeId ? '节点 ' + String(args.nodeId).slice(0, 100) : '新节点'
  const overwrite = args.replaceExisting === true ? '，覆盖现有结果' : ''
  return `项目 ${args.projectId}，${destination}${overwrite}。即将用 ${model} 生成${what}${prompt ? ' ' + prompt : ''}，将消耗模型额度。`
}
