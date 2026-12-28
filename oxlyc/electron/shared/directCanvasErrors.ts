import { getUiTextLocale } from '../i18n/uiText'

export const directToolErrors = {
  schema: '模型接口未接受工具定义',
  unsupported: '模型接口不支持工具调用',
  history: '模型接口未接受工具对话记录',
  request: '模型接口未接受工具请求',
} as const

export type DirectToolIssue = keyof typeof directToolErrors
export const englishDirectToolErrors = {
  schema: 'The API rejected the tool definitions',
  unsupported: 'The API does not support tool calls',
  history: 'The API rejected the tool call history',
  request: 'The API rejected the tool request',
} as const satisfies Record<DirectToolIssue, string>

const guidance = {
  schema: ['请核对所选接口是否兼容该模型的工具参数格式。', 'Check whether the API accepts the model’s tool parameter format.'],
  unsupported: ['请使用支持工具调用的模型和接口。', 'Choose a model and API that support tool calls.'],
  history: ['请先核对已完成的操作，再继续任务。', 'Review completed actions before continuing.'],
  request: ['接口没有明确说明原因，请核对模型与接口设置。', 'The API gave no specific reason. Check the model and API settings.'],
} as const

export function directToolFailureText(reason: DirectToolIssue, status: number, priorTools: boolean, locale = getUiTextLocale()) {
  if (locale === 'en') {
    const progress = priorTools ? 'Some tools already ran. Check the activity log before retrying. ' : 'No canvas tool has run yet. '
    return englishDirectToolErrors[reason] + ' (HTTP ' + status + '). ' + progress + guidance[reason][1]
  }
  const progress = priorTools ? '本轮已有工具调用，请查看执行记录，避免重复提交。' : '模型尚未调用具体的画布工具。'
  return directToolErrors[reason] + '（HTTP ' + status + '）。' + progress + guidance[reason][0]
}

// Only short explanatory questions. A second instruction, a request to
// inspect the project, or a fresh source must retain the normal task path.
const tool = /工具|函数调用|\b(?:tools?|function calls?)\b/iu
const failure = /拒绝|不支持|拦截|失败|出错|错误|报错|不成功|没成功|不可用|不能用|没法用|不兼容|被拒|reject|fail|denied|error|unsupported/iu
const question = /为啥|为什么|为何|怎么|什么|啥|哪个|哪些|哪一个|谁|原因|解释|说明一下|说说|吗[呀啊呢]?[\s?]*$|\b(?:why|what|which|how|explain)\b/iu
const operation = /继续|接着|再试|重试|重来|再来|重新|再调用|再执行|帮我查|检查|核对|查看|看看|读取|打开|画布|节点|附件|剧本|文件|资产|生成|创建|修改|删除|处理|导出|保存|翻译|改写|总结|[「“"《]|\b(?:continue|retry|again|check|inspect|show|read|open|canvas|files?|attachments?|nodes?|create|generate|edit|delete|save|export|translate|summarize)\b/iu
const followup = /^(?:(?:那|这个?|所以|到底|请|你|给我|刚才|上次|上轮|错误|报错|提示|API|接口|是)\s*){0,6}(?:(?:为什么|为啥|为何)(?:被?(?:拒绝|拦截|失败))?|怎么回事|怎么解决|什么意思|什么原因|解释一下|why|what happened)[了呀啊呢嘛吗吧?!。.\s]*$/iu

export function directToolQuestion(message: string, previousFailure = false) {
  const text = message.trim().normalize('NFKC')
  if (!text || text.length > 180 || /[\r\n]/u.test(text) || operation.test(text)) return false
  if (previousFailure && followup.test(text)) return true
  if (!tool.test(text) || !previousFailure && !failure.test(text)) return false
  const clauses = text.split(/[,;!?。.]+/u).map(part => part.trim()).filter(Boolean)
  return clauses.some(part => question.test(part)) && clauses.every(part =>
    question.test(part) || tool.test(part) && failure.test(part))
}
