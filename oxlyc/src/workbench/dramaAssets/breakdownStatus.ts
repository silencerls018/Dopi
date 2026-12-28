import { flowLabel } from './assetFlowLabels'
import type { BreakdownDraft } from './originalBreakdown'
import type { BreakdownPhase, SkillBreakdownState } from './skillBreakdownTask'

const phases = {
  preparing: '准备剧本与规则', waiting: '等待模型回复', receiving: '正在接收正文',
  checking: '正在核对回复', saving: '正在保存工作稿', validating: '正在校核全剧总表',
} as const satisfies Record<BreakdownPhase, string>

export function breakdownStatus(job: SkillBreakdownState) {
  const writing = job.saved?.draft.assetWriting
  switch (job.status) {
    case 'running': return writing && writing.completed < writing.total ? flowLabel('正在写资产提示词') : flowLabel(phases[job.phase ?? 'preparing'])
    case 'pausing': return flowLabel('正在暂停')
    case 'paused': return flowLabel('拆解已暂停')
    case 'preview': return flowLabel('拆解完成，待核对')
    case 'error': return job.saved?.draft.rejectedReply ? flowLabel('工作稿已收到，需修正') : flowLabel('拆解需处理')
    default: return ''
  }
}

export function savedBreakdownProgress(draft: BreakdownDraft) {
  const writing = draft.assetWriting
  return writing ? flowLabel('已保存 {0} / {1} 条资产提示词', writing.completed, writing.total)
    : flowLabel('已保存 {0} / {1} 段', draft.completed, draft.units.length)
}

export function nextAssetLabel(writing: NonNullable<BreakdownDraft['assetWriting']>) {
  return flowLabel('第 {0} 项{1}', writing.completed + 1, writing.currentName ? ' · ' + writing.currentName : '')
}
