// Recoverable nodes persist a plain error string. Match only host-authored
// reasons, never arbitrary text from a provider, to restore the right actions.
export const doubaoMediaPauseMessages = {
  confirmation: '豆包正在等待确认。请先在豆包原对话中确认参数，再查询原任务。画布不会重复提交。',
  parameters: '豆包请求确认视频参数。请在原对话核对参数及额度，已确认请勿重复发送。',
  continued: '豆包原对话已有后续消息，原任务尚未返回视频。请勿重复确认。',
  sent: '豆包已收到生成确认，暂未返回视频。可继续查询，请勿重复确认。',
  uncertain: '暂时无法确认豆包是否收到了确认消息。请查询原任务，不要再次发送。',
  attention: '豆包回复需要处理，已暂停查询。请查看豆包原对话，处理后可再查询原任务。',
} as const

export function doubaoMediaPauseReason(message?: string) {
  return (Object.keys(doubaoMediaPauseMessages) as (keyof typeof doubaoMediaPauseMessages)[])
    .find(reason => doubaoMediaPauseMessages[reason] === message)
}

export function doubaoConfirmationGrantKey(nodeId: string, taskId: string) {
  return JSON.stringify(['doubao-video-confirmation', nodeId, taskId])
}
