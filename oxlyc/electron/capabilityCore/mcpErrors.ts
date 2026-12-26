import { ZodError } from 'zod'
import { readCanvasOperationRejection } from '../shared/canvasOperationRejected'
import { DRAMA_REPAIR_REQUIRED, DramaSubmissionRepair } from '../shared/dramaSubmissionRepair'
import { canvasRejectionReceipt } from './mcpCanvasResults'
import { PendingFileError } from './workspace/pendingFiles'

type Phase = 'validate' | 'confirm' | 'execute' | 'format'
const instructions: Record<string, string> = {
  invalid_arguments: '核对 tools/list 的参数、必填项和枚举，再修正请求。',
  analysis_source_missing: '拆解尚未启动。核对本轮可读取的剧本附件或文字节点。找不到用户指定的版本时只请用户补充这份剧本，不要改用其他文件。',
  revision_changed: '重新读取最新画布或正文，核对范围并重新预演，勿强行覆盖。',
  prompt_reference_missing: '保留已写好的内容。按 nodeId 读取当前节点的 connectedImageTitles，必要时查本场素材目录。素材区只用现有准确名称，展示顺序写入正文。确认对应关系后只修正引用，用当前 version 写回同一节点，不要重发原稿或新建节点。',
  prompt_reference_ambiguous: '核对本节点的连线与本场素材目录，保留已有绑定。不能唯一确定时只询问有歧义的素材。',
  prompt_reference_stale: '保留原绑定，核对当前项目中的原文件与版本，不要自行换成同名图片。',
  not_found: '按项目及画布核对对象 ID，重名时不要猜测。',
  ambiguous_target: '列出同名候选并核对目标 ID，不要按顺序猜测。',
  locked: '保留原内容，待用户解锁或当前任务结束后重新读取。',
  access_denied: '核对本次授权的项目、画布和工具目录。',
  confirmation_required: '在 Dopi 中确认生成后再继续。',
  cancelled: '停止执行，等待用户重新授权。',
  timeout: '操作可能仍在执行。先查原任务或读回目标，不要重复提交写入或生成。',
  unavailable: '检查 Dopi 连接和工作区状态，先查原结果再决定是否继续。',
  awaiting_user: '等待用户作出选择。',
  execution_failed: '核对错误与目标当前状态，确认哪些变更已生效后再继续。',
}

export function diagnostic(error: unknown): string {
  if (error instanceof ZodError) return '参数校验失败。' + error.issues.slice(0, 5)
    .map(issue => issue.path.join('.') + ' ' + issue.message).join('，').slice(0, 480)
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/([?&](?:key|token|signature|access_token|api_key)=)[^&#\s]+/gi, '$1[redacted]').slice(0, 1500)
}

function classify(error: unknown, message: string, phase: Phase) {
  const checked = readCanvasOperationRejection(error)
  if (checked) return checked.reason
  if (error instanceof ZodError || phase === 'validate') return 'invalid_arguments'
  if (/超时|timed? ?out|timeout|aborterror/i.test(message)) return 'timeout'
  if (/已变化|版本.*变|已切换|已有变|画布.*更新|已失效|过期|冲突/.test(message)) return 'revision_changed'
  if (/已锁定|请先解锁/.test(message)) return 'locked'
  if (/找不到|不存在|未找到/.test(message)) return 'not_found'
  if (/授权|禁止|不能操作|只能操作|不属于/.test(message)) return 'access_denied'
  if (/连接|未启动|fetch failed|ECONN|请先在 Dopi 打开/i.test(message)) return 'unavailable'
  return 'execution_failed'
}

export function toolFailure(error: unknown, phase: Phase, safeRead: boolean, hermes?: boolean) {
  if (phase === 'execute' && error instanceof DramaSubmissionRepair) {
    const { taskId, unitId, revision, performed } = error
    const message = diagnostic(error)
    const instruction = '本次校验未通过，任务内已有工作稿。用同一 taskId 查询 status.recovery，核对原文并按最新 repairRevision 修正出错字段。不要重开任务或重交相同内容。'
    return { isError: true, content: [{ type: 'text', text: '错误：' + message + '\n' + instruction }],
      structuredContent: { status: 'error', code: DRAMA_REPAIR_REQUIRED, phase, performed, retryable: false,
        taskId, unitId, revision, message, instruction } }
  }
  if (error instanceof PendingFileError) {
    // The recovery handle belongs only to the desktop chat, never to a model.
    return { isError: true, content: [{ type: 'text', text: error.message }],
      structuredContent: { status: 'error', code: 'file_pending', phase, performed: false, retryable: false, message: error.message } }
  }
  const refusal = hermes && canvasRejectionReceipt(error)
  if (refusal) return { content: [{ type: 'text', text: JSON.stringify(refusal) }], structuredContent: refusal }
  const message = diagnostic(error)
  const code = classify(error, message, phase)
  const instruction = instructions[code] ?? instructions.execution_failed
  const retryable = safeRead && (code === 'timeout' || code === 'unavailable')
  const operation = /^operations\[(\d+)\]（第 \d+ 步）未通过，本批未执行。/.exec(message)
  const performed = safeRead || phase === 'validate' || phase === 'confirm' || operation || readCanvasOperationRejection(error)
    ? false : 'unknown'
  const fields = operation ? ['operations[' + operation[1] + ']']
    : error instanceof ZodError ? error.issues.map(issue => issue.path.join('.')).slice(0, 8) : undefined
  return {
    isError: true,
    content: [{ type: 'text', text: '错误：' + message + '\n' + instruction }],
    structuredContent: { status: 'error', code, phase, performed, retryable, message, instruction,
      ...(fields && { fields }), ...(operation && { step: Number(operation[1]) + 1 }) },
  }
}
