import type { BreakdownDraft } from './originalBreakdown'
import type { BreakdownPhase, SkillBreakdownState } from './skillBreakdownTask'

const phases: Record<BreakdownPhase, string> = {
  preparing: '准备剧本与规则', waiting: '等待模型回复', receiving: '正在接收正文',
  checking: '正在核对回复', saving: '正在保存工作稿', validating: '正在校核全剧总表',
}

export function breakdownStatus(job: SkillBreakdownState) {
  const writing = job.saved?.draft.assetWriting
  switch (job.status) {
    case 'running': return writing && writing.completed < writing.total ? '正在写资产提示词' : phases[job.phase ?? 'preparing']
    case 'pausing': return '正在暂停'
    case 'paused': return '拆解已暂停'
    case 'preview': return '拆解完成，待核对'
    case 'error': return job.saved?.draft.rejectedReply ? '工作稿已收到，需修正' : '拆解需处理'
    default: return ''
  }
}

export function savedBreakdownProgress(draft: BreakdownDraft) {
  const writing = draft.assetWriting
  return writing ? `已保存 ${writing.completed} / ${writing.total} 条资产提示词`
    : `已保存 ${draft.completed} / ${draft.units.length} 段`
}

export function nextAssetLabel(writing: NonNullable<BreakdownDraft['assetWriting']>) {
  return `第 ${writing.completed + 1} 项${writing.currentName ? ' · ' + writing.currentName : ''}`
}
