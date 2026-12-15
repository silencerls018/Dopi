/**
 * 剧本 → 定妆/定景 launcher（Tier2，复刻 storyboardLauncher 模式）。
 *
 * CanvasAssistantPanel 监听定妆请求，将剧本和角色、场景建卡指令提交给画布助手。
 *
 * 用 window CustomEvent（而非共享 zustand 切片），让 launcher 跨 React 生命周期可用
 * （切换 workspace mode 时面板会重挂）。与 storyboardLauncher 同构。
 */

export const FIXATION_PLANNING_EVENT = 'oxlyc:generation:fixation:request' as const

export type FixationPlanningRequest = {
  /** 用户在创作区写的剧本全文（或选中段）。 */
  storyText: string
  /** 来源标签（analytics / UI）。 */
  source?: string
}

/** 发给 fixation planner agent 的用户消息（方法论在 skill 正文，这里只递剧本 + 一句指令）。 */
export function buildFixationPlanningMessage(storyText: string): string {
  const trimmed = storyText.trim()
  return [
    '请从下面这段剧本里识别出主要角色与关键场景，为每个建一张卡节点并注入身份板/场景板提示词，写入生成画布。',
    '',
    '--- 剧本正文 ---',
    trimmed,
    '--- 剧本正文结束 ---',
  ].join('\n')
}
