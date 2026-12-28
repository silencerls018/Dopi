import { flowLabel } from './assetFlowLabels'
import type { ProjectAnalysisSummary } from '../../../electron/shared/drama/projectAnalysis'

const statusLabel = { collecting: '待继续', analysis: '分析草稿', ready: '待入库', published: '已入库' } as const
export const taskStatus = (task: ProjectAnalysisSummary) =>
  task.status === 'collecting' && task.finalReviewError ? flowLabel('待修正') : flowLabel(statusLabel[task.status])
export const taskTitle = ({ scriptTitle, scope }: ProjectAnalysisSummary) =>
  (scriptTitle && scriptTitle !== scope ? [scriptTitle, scope].filter(Boolean).join(' · ') : scope) || flowLabel('项目分析')

export function analysisContinuationPrompt(task: ProjectAnalysisSummary) {
  const title = task.scriptTitle || task.scope
  const scope = task.scope !== title ? '，范围为「' + task.scope + '」' : ''
  return [
    '继续《' + title + '》的全剧资产分析' + scope + '（taskId：' + task.taskId + '）。',
    '请先查看这项任务的最新进度，沿用已保存的分段和原写词设置（' + task.promptSource + '）。',
    task.finalReviewError
      ? '末段工作稿已保存。请按原任务的校验记录核对出错场次与原文，修正对应分段，再用已保存的末段重新校验。校验信息：' + task.finalReviewError
      : (task.nextUnitLabel ? '当前记录的下一段为「' + task.nextUnitLabel + '」。' : '') + '请从尚未提交的分段继续，完成后给我资产库核对入口。',
  ].join('\n')
}
