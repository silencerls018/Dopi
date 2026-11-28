import type { WorkflowSnapshot } from '../../../../../electron/comfyui/workflowContract'

export function workflowRunFeedback(value: WorkflowSnapshot, previousIds?: Set<string>): string {
  const pending = value.runs.find(run => ['submitting', 'queued', 'running', 'recoverable'].includes(run.state))
  if (pending?.state === 'recoverable') return '任务状态仍待确认，未重复提交。请检查服务连接后刷新。'
  if (pending) return pending.state === 'running' ? '任务正在运行，结果会自动回到画布。' : '任务已提交，正在等待 ComfyUI 处理。'
  if (previousIds) {
    const submitted = value.runs.find(run => !previousIds.has(run.id))
    if (submitted?.state === 'failed') return '任务未能运行，请查看下方错误。'
    if (submitted?.state === 'completed') return '任务已完成，结果已更新。'
    return '已更新原任务状态，本次没有重复提交；需要再次生成时请点击运行。'
  }
  return value.runs.some(run => run.state === 'not_found')
    ? '已检查：该节点没有运行中的任务，旧记录已保留，可以运行。'
    : '状态已刷新，该节点没有运行中的任务。'
}
