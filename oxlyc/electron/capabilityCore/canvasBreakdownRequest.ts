import { isScriptHeading } from '../shared/drama/originalBreakdownUnits'
import { canvasBreakdownShortcut, canvasMaterialGuidance } from '../shared/dramaAnalysisTool'

export type BreakdownSource = { title: string; attachmentId?: string; sourceCanvasId?: string; sourceNodeId?: string }
export type BreakdownRequest = { command: string; script?: string; sources?: BreakdownSource[]; sourceNodeId?: string; scopeCommand?: string }
export const canvasChoiceAnswer = (text: string) => text.trim().replace(/^关于“[^\r\n]{1,600}”：/u, '').trim()

const outsideAction = /[?吗么]|是否|能否|可否|能不能|可以不|如何|怎样|请问|进度|状态|教程|假如|如果|例如|假设|解释|有没有|还是|或者|怎么|为什么|流程|功能|按钮|逻辑|工具|问题|方案|命令|这个词|已经|完成了|好了|失败|说过|提到|讨论/u
const hold = /等我|等一下|等等|暂停|取消|撤销|算了|别急|先停|先看|先让我|确认|核对|审核|预览|同意后|再决定|稍后|暂缓|待定|先别|不要了|给我看|发我看|让我看|再说/u
const negative = /(?:不|别|勿|禁止|无需|拒绝|没|以后再|待会)[^,。!;]{0,30}(?:拆|提取|库|发布|建卡|执行|操作|写入|保存|建立|修改|动)|(?:不要|不用|别了)(?:$|[,。!;])/u
const limited = /(?:只|仅)(?:要|做|先)?(?:分析|预览|看|给|列|聊天|在聊天|在对话|拆清单)|仅供|草稿|先分析|先给我|只发|只在画布|只建节点|在(?:聊天|对话)(?:中|里)?(?:列|给|回复)/u
const otherWork = /提示词|写词|prompt|写作规则|生成(?!资产库)|出图|生图|画图|绘制|配音|渲染|分镜|关系图|写回|导出|铺到|铺上|(?:添加|创建|新建|生成).{0,8}节点/iu
const requestPrefix = /^(?:请|麻烦|你|给我|帮我|替我|现在|直接|马上|先|继续|开始|重新|再|只|仅|就|把|将|从|按|对|用|根据|我要|我想|来)+/u

function breakdownClause(clause: string) {
  const request = clause.replace(requestPrefix, '')
  const verb = /拆解?|提取|抽取|创建|建立|建好|新建|建|生成/u.exec(request)
  if (!verb) return false
  const before = request.slice(0, verb.index)
  if (before && (before.length > 80 || !/(?:剧本|文档|节点|附件|场|集|全剧|选中|当前|项目|上面|下面|内容|这段|这份|粘贴|第[\d一二三四五六七八九十]+份|资产|道具|人物|角色|(?:SC|EP)\d+|\.docx?|\.txt|\.pdf)/iu.test(before))) return false
  if (/资产|道具|人物|角色/u.test(before) && /^(?:拆解?|提取)(?:出来|一下|出)?(?:吧|下|来)?$/u.test(request.slice(verb.index))) return true
  const object = request.slice(verb.index + verb[0].length)
  if (/^(?:拆解?|提取|抽取)$/u.test(verb[0])) {
    return /^(?:一下|下|出|成|本次|当前|这份|这个|这段|这部|剧本|这场|本场|全剧|里|面|中|的|全部|所有|制作|(?:SC|EP)\d+|第[\d一二三四五六七八九十]+[集场份])*(?:资产(?!库)|(?:角色|人物)、场景、道具)(?:清单|列表|吧|呀|啊|了|一下|并|直接|然后|再|放|入库|加入|到|建|保存|写入|$)/iu.test(object)
  }
  return /^(?:本项目|项目|全剧|的)*资产库(?:吧|呀|啊|了|一下)?$/u.test(object)
}

// Only an instruction preceding the script can authorize delivery. Never scan
// dialogue, file contents or the question displayed above a button for intent.
export function canvasBreakdownRequest(message: string): BreakdownRequest | undefined {
  const answer = canvasChoiceAnswer(message)
  const lineEnd = answer.search(/[\r\n]/u)
  const first = (lineEnd < 0 ? answer : answer.slice(0, lineEnd)).trim()
  if (!first || first.length > 500 || isScriptHeading(first) && !/^(?:第\s*[\d一二三四五六七八九十]+\s*[集场]|(?:SC|EP)\s*\d+)\s*(?:请|帮我|直接|只|拆|提取)/iu.test(first)) return
  const body = answer.slice(first.length).trim()
  const shortcut = first === canvasBreakdownShortcut && body.includes(canvasMaterialGuidance)
    && body.endsWith('不复述内部参数或重试过程，不另建画布节点，不生成媒体。')
  if (shortcut) {
    const source = /^用 payload 传当前画布的真实 sourceCanvasId 和 sourceNodeId=([^\r\n]+)，仅拆解此文字节点。$/mu.exec(body)
    if (!source) return { command: first }
    try {
      const sourceNodeId: unknown = JSON.parse(source[1])
      if (typeof sourceNodeId === 'string' && sourceNodeId) return { command: first, sourceNodeId }
    } catch { /* an edited or truncated shortcut is no longer bound to a node */ }
    return
  }
  let script: string | undefined
  if (body) {
    const lines = body.split(/\r\n?|\n/u, 6)
    const heading = lines.findIndex(isScriptHeading)
    if (heading < 0 || lines.slice(0, heading).some(line => !/^(?:《[^》]+》|(?:以下是|这是)?(?:剧本|正文|原文)(?:如下)?[：:]?|\x60{3}[\w-]*)?$/u.test(line.trim()))) return
    script = body.slice(body.indexOf(lines[heading])).replace(/\s*\x60{3}\s*$/u, '')
  }
  const command = first.normalize('NFKC').trim()
  const text = command.replace(/\s+/gu, '')
    .replace(/(?:不(?:要|需要|用|必)?|无需|别|暂缓|稍后|之后再|晚点|以后再)(?:再|给我|先)?(?:生成图片|生成视频|出图|生图|写提示词|写词)|提示词(?:留空|先不写|不用写|以后再写)/gu, '')
  if ([outsideAction, hold, negative, limited, otherWork].some(test => test.test(text))) return
  const english = /^(?:please\s+)?(?:extract|break down)\s+(?:the\s+)?(?:script\s+|production\s+)?assets(?:\s+from\s+(?:this|the)\s+script)?[.!]*$/iu.test(command)
  const clauses = text.replace(/^(?:工作|开始工作|现在|来)[,。!:]/u, '').split(/[,。!;:]/u)
  if (!english && !breakdownClause(clauses[0])) return
  return { command, script }
}
