import type { GenerationCanvasNode, GenerationNodeRunRecord } from '../model/generationCanvasTypes'

// 旧版只因画幅不一致而判失败的本地任务。不能用其它参数错误、可编辑的当前模型或路径推断任务。
const aspectError = /原生输出为 (\d+x\d+)，与所选画幅 (\d+:\d+) 不一致；已保留原始结果，请勿重复提交。/
const localTaskId = /^media-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

function original(node: GenerationCanvasNode, run: GenerationNodeRunRecord | undefined) {
  const query = run?.query
  if (!run?.id || run.resultId || !query || query.vendor !== 'doubao-native-image' ||
      !/^doubao-native-image\/seedream-[\d.]+(?:-[a-z0-9]+)*$/.test(query.modelKey) ||
      !['text_to_image', 'image_edit'].includes(query.taskKind) ||
      !localTaskId.test(query.taskId) || run.taskId !== query.taskId ||
      node.result?.taskId === query.taskId || (Array.isArray(node.history) && node.history.some(item => item?.taskId === query.taskId))) return
  const match = typeof run.error === 'string' && aspectError.exec(run.error)
  if (!match || (run.error?.includes('taskId=') && !run.error.includes(`taskId=${query.taskId}, kind=${query.taskKind})`))) return
  return { query, size: match[1], ratio: match[2], createdAt: run.completedAt || run.updatedAt }
}

export function doubaoAspectRecovery(node: GenerationCanvasNode) {
  if (node.kind !== 'image' || (node.status !== 'error' && node.status !== 'recoverable') || !Array.isArray(node.runs)) return
  const [latest, previous] = node.runs
  if (!latest || latest.status !== node.status || latest.id === node.meta?.capabilityGenerationId ||
      !node.error || node.error !== latest.error) return
  const current = original(node, latest)
  if (!current) return
  const older = previous?.status === 'error' && previous.taskId !== latest.taskId && previous.id !== latest.id &&
    previous.query?.taskKind === current.query.taskKind ? original(node, previous) : undefined
  return { current, older }
}
