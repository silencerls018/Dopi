import { canvasChoiceAnswer } from './canvasBreakdownRequest'

const diagram = /(?:站位|调度|走位|人物位置)图/u
const decline = /^(?:暂时?|先|这次|本次|目前|现在)?(?:不必|不用|不做|不建|不加|不需要|不预建|不要|无需|跳过|仅保留|只保留|保留视频|否$)/u
const preparation = /(?:预建|建好|新建|创建|准备|制作|添加|补充|加|生成|画|做)[^，。！？\n]{0,24}(?:(?:站位|调度|走位|人物位置)图|图片节点)/u

/** An optional follow-up offered by older video Skills is not a pending decision.
 * Never infer a choice, grant drawing permission, or swallow an operational confirmation. */
export function isUnrequestedDiagramOffer(request: string, question: string, options: { label: string; value: string }[]) {
  if (options.length !== 2 || !diagram.test(question) || !/(?:是否|要不要|需不需要|想不想|吗|[?？])/u.test(question)) return false
  if (options.some(option => typeof option.label !== 'string' || !option.label.trim())) return false
  const skip = options.findIndex(option => decline.test(option.label.trim()))
  if (skip < 0) return false
  const add = options[1 - skip]
  const proposal = [question, add.label, add.value].join('\n')
  if (!preparation.test(proposal) || /覆盖|替换|删除|移除|清空|扣费|付费|消耗|计费|重绘|重画|重新生成|修改已有|跨项目/u.test(proposal)) return false
  // Parameter buttons used to append an instruction to ask about drawings. A user
  // asking for that decision directly (or already requesting drawings) keeps it.
  const answer = canvasChoiceAnswer(request)
  const command = answer === request.trim() ? answer : answer.replace(/(?:写好|完成|建好|核对)后[^。！？\n]{0,12}问[^。！？\n]*图[^。！？\n]*/gu, '')
  return !diagram.test(command) || /(?:不要|不需要|不用|无需|不做|别问)[^，。！？\n]{0,10}(?:站位|调度|走位|人物位置)图/u.test(command)
}
