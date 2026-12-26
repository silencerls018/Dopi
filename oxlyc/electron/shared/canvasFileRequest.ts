import { screenplayHeading } from './drama/screenplayScenes'

// Only the user's current request can enable an export. Examples, quoted
// instructions and pasted source are data, including on a follow-up turn.
const file = /文件(?!夹|名)|附件|文档|字幕|下载链接|\b(?:srt|vtt|ass|ssa|txt|md|markdown|json|csv|tsv|files?|documents?|subtitles?)\b/iu
const create = /(?:打包|导出|另存|保存|存成|做成|整理[成为]|输出|生成|写成|写一[份个]|交付|转成|转为|发送|提供|制作|补发|重发)/iu
const asFile = /(?:以|用|按|采用).{0,20}(?:形式|方式|格式|文件|文档|\b(?:srt|vtt|ass|ssa|txt|md|markdown|json|csv|tsv)\b)\s*(?:给我|提供|发我|发送|发给我|交付|输出|保存|导出)|(?:文件|文档|字幕|\.md).{0,12}(?:补发|重发|导出|另存|保存(?:为|一份))/iu
const send = /(?:给我|发我|发给我|发(?:一[份个])?(?=文件|附件|字幕|\s*\.?md\b)|给一份|出一份|给个|我要|我想要|只要|只需要|发个|来个)(?!看|读|检查|核对|分析|解释|总结|找|打开|翻译|拆).{0,24}(?:文件(?!夹|名)|附件|文档|字幕|下载链接|srt|vtt|txt|markdown|md\b|json|csv|tsv)(?:[呗啊呀吧呢了哦嘛就行 ]|$)|(?:文件(?!夹|名)|文档|字幕|附件|srt|vtt|txt|markdown|md\b|csv|json).{0,24}(?:给我一份|直接给我|给我(?:[吧呗]|$)|发我|发给我|供我下载|下载链接)/iu
const english = /\b(?:export|save|write|send|resend|create|generate|download|make|give me)\b.{0,45}\b(?:files?|documents?|subtitles?|srt|vtt|ass|ssa|txt|markdown|md|json|csv|tsv)\b/iu

const negative = /(?:不要|不需要|不用|(?<![分类个特识区])别|禁止|无需|不准|不必|不许|不允许|请勿|不得|没(?:有)?(?:让|叫|说|要求)你?|不让你|不是让你|不想|先不(?!要|用)|暂不(?!要|用)|不再|不(?=导出|保存|发|写入|生成|打包|交付|下载))(?:你|帮我|给我|再|去|直接|真的?|实际|继续|自动|重新|马上|\s){0,8}/gu
const noDelivery = /^(?:保存|导出|生成|下载|写入|打包|交付|另存|创建|发送|发给我|补发|重发|发我)|^.{0,12}(?:文件|附件|压缩包|\b(?:md|txt|markdown|csv|zip)\b)/iu
const otherTarget = /^(?:(?:往|在|向|到|把|写入?|写到|保存到?|存到|放到|修改|动|改动|更新|操作|添加到|创建|新建|生成).{0,10}(?:画布|资产库|节点)|(?:覆盖|修改|改动|更改|替换|删除|编辑|写回|动|改).{0,4}原(?:始|来)?的?(?:文件|件|稿|文档|文))/u
const chatOnly = /(?:只|仅)(?:要|用|在|发|贴|需|给我|输出|回复).{0,6}(?:聊天|文字|正文|回答|文本|对话)(?!文件|附件|文档)|(?:只|仅)(?:查看|看看|读|分析|检查|解释|讨论|告诉我|看一下)|\b(?:chat only|text only|read.only)\b/iu
const refusal = /\b(?:do not|don't|never)\s+(?:save|create|export|send|write|generate)\b/iu
const question = /(?:吗|么|嘛|[?？])$|(?:能不能|是否支持|可不可以).{0,24}(?:文件|文档|导出)|^(?:(?:请问|请教|教我|告诉我|我想知道)?(?:为什么|如何|怎么|怎样|哪里|哪儿)|能否|能不能|可不可以|是否|支持|(?:你们?)?(?:能否|能不能|是否支持))|(?:文件|附件|文档|\.md).{0,8}(?:哪里|哪儿|在哪|位置|路径)|^(?:can you|do you support|how (?:can|do|to)|why)\b/iu
const inspect = /^(?:请|给我|帮我|你|先|再|麻烦|我想)*(?:查看|看看|看一下|检查|核对|分析|总结|解释|说明|读取|打开|翻译|找找|告诉我|请问)|^(?:explain|inspect|review|summarize|translate)\b/iu
const description = /(?:建议|意见|思路|方法|步骤|教程|做法|原因|文件名|文件夹|生成的?时间|格式的?回复)(?:吧|呀|啊|就行|给我|告诉我)?$/u
const afterInspection = /(?:后|完|接着|并|然后|再)(?:直接|帮我|给我)?(?:导出|另存|生成|保存|补发|给我|发给我|发我|交付|打包)/u
const example = /^(?:假设|如果|例如|比如|示例|举例|>|假如|for example\b|suppose\b)/iu
// A polite request in question form can offer a draft for confirmation.
// A capability, location or troubleshooting question cannot.
const tentative = /^(?:请问|请|麻烦|那|你|您|能不能|能否|可以|可不可以|能|方便|帮我|直接|把|再|给我|发我|发给我|补发|重发|提供|以|用|将|(?:这份|这个)?文件给我)|^can you (?:send|give|resend) me\b/iu

// A workspace deliverable may have any subject or format. Keep edits that
// only make sense for an existing delivery separate from new work.
const output = /(?:打包|导出|另存|保存|存成|交付|发给我|发我|补发|重发|供我下载|出一份|给我一?[个份套]|给一份|要一[个份套]|做(?!了?什么)|设计一?[个份套张]|来一?[个份套]|创建|新建|制作|生成|写一?[个份套]|整理成|改成|转成|改[一下好完]|修改|写成|批量转换|输出一?[个份套]|帮我(?:做|写|改)|开发|搭建|编写|重做|重写|\b(?:bundle|package|zip(?=\s)|build|develop|create|make|save|export|write|generate|revise|update|convert|deliver|send me)\b)/iu
const revision = /(?:再加|加一|加上|添加|追加|补上|补充|去掉|删掉|删除|移除|换成|替换|改为|调整|重排|重来|优化|完善|修正|修复|润色|精简|扩写|简短|缩短|只留|保留|继续改|\b(?:add|append|remove|replace|edit|fix|shorten|expand)\b)/iu

function requestText(message: string) {
  const request = message.normalize('NFKC').trim()
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|~{3}[\s\S]*?(?:~{3}|$)/gu, ' ')
    .replace(/“[^“”]*”|「[^「」]*」|‘[^‘’]*’|"[^"]*"|\x60[^\x60\n]*\x60|(?<![a-z])'[^'\n]*'(?![a-z])/giu,
      quote => /\.(?:srt|vtt|ass|ssa|txt|md|json|csv|tsv).$/iu.test(quote) ? '文件' : '素材')
    .split(/(?:原文|原稿|原词|剧本正文|剧本原文|以下是原文|字幕原文|以下内容|示例|例子|举例|比如|例如|正文)\s*:|(?:^|\n)\s*剧本\s*:/u, 1)[0]
    .trim()
  const lines = request.split('\n')
  const scene = lines.length > 1 ? lines.findIndex(line => !!screenplayHeading(line)) : -1
  const text = scene < 0 ? request : lines.slice(0, scene).join('\n').trim()
  return text.length > 800 ? text.slice(0, 300) + '\n' + text.slice(-400) : text
}

type FileIntent = 'file' | 'output' | 'revision' | 'declined' | 'unknown'

// A document can be input to another task ("用附件生成一张图"). A delivery
// verb must govern the file itself or explicitly name the output format.
function deliversFile(part: string, hasOutput: boolean) {
  if (!file.test(part)) return false
  if (hasOutput && /^(?:取名|命名|文件名|叫)/u.test(part)) return true
  const action = part.search(create)
  return (action >= 0 && file.test(part.slice(action))) || asFile.test(part) || send.test(part) || english.test(part)
}

function fileIntent(message: string): FileIntent {
  const request = requestText(message)
  if (!request) return message.trim() ? 'declined' : 'unknown'
  let readOnly = false, asksFile = false, asksOutput = false, revising = false
  for (const sentence of request.split(/[。;!\n]|(?<=\?)/u)) {
    if (example.test(sentence.trim())) {
      readOnly = true
      continue
    }
    for (const clause of sentence.split(/,|而是/u)) {
      // "我不是让你给我文件吗" repeats an instruction. Keep the negative
      // in "我不是让你不要给我文件吗" and reject plain capability questions.
      const part = clause.trim().replace(/^(?:我)?(?:刚才|之前|刚刚|前面)?不是(?:让|叫|说过|说了?|要求|请|要)你?(.+?)(?:的?[吗么嘛])\??$/u, '$1').trim()
      if (!part) continue
      if (chatOnly.test(part) || refusal.test(part)) return 'declined'
      if (question.test(part) || example.test(part)) {
        if (tentative.test(part) && file.test(part) && !inspect.test(part) &&
            /给我|发我|发给我|补发|重发|提供|交付|\bme\b/iu.test(part) &&
            !/为什么|怎么|哪里|哪儿|位置|路径|不(?:要|用|许|需要)|别|只看/u.test(part)) continue
        readOnly = true
        continue
      }
      const negations = [...part.matchAll(negative)]
      if (negations.length) {
        for (const negation of negations) {
          const target = part.slice(negation.index + negation[0].length)
          if (!otherTarget.test(target) && noDelivery.test(target)) return 'declined'
        }
        continue
      }
      if (description.test(part) || part === '素材' ||
          (inspect.test(part) && !afterInspection.test(part))) {
        readOnly = true
        continue
      }
      if (deliversFile(part, asksOutput)) {
        asksFile = true
      } else {
        asksOutput ||= output.test(part)
        revising ||= revision.test(part)
      }
    }
  }
  if (asksFile) return 'file'
  if (asksOutput) return 'output'
  if (revising) return 'revision'
  return readOnly ? 'declined' : 'unknown'
}

export function asksForCanvasFile(message: string) {
  return fileIntent(message) === 'file'
}

export function explicitlyDeclinesCanvasFile(message: string) {
  return fileIntent(message) === 'declined'
}

export function requestsWorkspaceOutput(message: string, continuing = false) {
  const intent = fileIntent(message)
  return intent === 'file' || intent === 'output' || (continuing && intent === 'revision')
}
