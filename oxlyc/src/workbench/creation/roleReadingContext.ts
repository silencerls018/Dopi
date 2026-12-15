export type CreationReadingContext = {
  scriptTitle: string
  fullScript: string
  currentLabel: string
  currentText: string
  updatedAt: number
}

export function roleReadingInstructions(roleId: string, userRequest: string, context: CreationReadingContext): string {
  const explicitlyRequestsFullScript = /完整剧本|全部剧本|通读|全文|全剧|整体剧本/.test(userRequest)
  const readsFullScript = roleId === 'director' || roleId === 'film-director' || roleId === 'screenwriter' || explicitlyRequestsFullScript
  const pageFacts = `【本轮页面事实】当前激活页面：${context.currentLabel}。用户消息中的“这场戏”“这一场”“当前镜头”指此页面；当前材料版本如下。`
  if (readsFullScript) {
    const fullScript = `【剧本名称变量】${context.scriptTitle.trim() || '（未提供）'}\n\n${context.fullScript || '（当前文稿为空；创作材料可在用户消息或附件中。）'}`
    // Remove only an exact duplicate in this request. Never assume an earlier
    // conversation still contains the source, or discard revision instructions.
    const currentText = context.fullScript && context.currentText === context.fullScript
      ? '本页即上方完整剧本。'
      : context.currentText
    return `${pageFacts}\n\n【完整剧本文稿】\n${fullScript}\n\n【当前唯一工作页面：${context.currentLabel}】\n${currentText}`
  }
  return `${pageFacts}\n本轮附带的是当前页面内容，未附带完整剧本文稿。\n\n【当前唯一工作页面：${context.currentLabel}】\n${context.currentText}`
}
