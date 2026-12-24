import { CanvasOperationRejected } from '../shared/canvasOperationRejected'

type Change = { absolute: boolean; value: number }
type Requirements = { seconds?: Change; shots?: Change }
const digit = '零一二三四五六七八九'

function quantity(text: string): number {
  if (/^\d/.test(text)) return Number(text)
  const [tens, units] = text.replace('两', '二').split('十')
  if (units === undefined) return digit.indexOf(tens)
  return (tens ? digit.indexOf(tens) : 1) * 10 + digit.indexOf(units)
}

// A cut's length, an optional allowance or a limit is not a new node total.
function wholeDuration(prefix: string) {
  if (/(?:总长|总时长|整体时间|总时间|视频时长|全片时长)(?:从\d+(?:\.\d+)?秒)?$/u.test(prefix)) return true
  return /^(?:请|帮我|给我|给|再|多|就|直接|最后|一共|把|将|这个|在|原有|基础上|视频|节点|总共|整段|整体|总|时间|时长|长度|全片|本组|:)*$/u.test(prefix)
}

function requestedTiming(request: string): Requirements {
  const result: Requirements = {}
  for (const raw of request.normalize('NFKC').split(/[。;!?\n,]/u)) {
    const clause = raw.replace(/\s+/gu, '')
    if (/(?:不要|不用|别|并非|不是|不能|无需|不必|不想|不加|可以|可选|允许|最多|至少|至多|以上|以内|左右|上下|大约|大概|尽量|例如|比如|或者|能否|是否)/u.test(clause)) continue
    const change = /(增加到|延长到|缩短到|改为|改成|改到|调整为|调整到|设为|变成|加到|增加|新增|加上|添加|加入|加长|延长|加|缩短|减少|减去|删掉)(\d{1,4}(?:\.\d+)?|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(秒钟?|s|个?镜头|镜)(?!左右|上下|至|到|[-~])/iu.exec(clause)
    if (!change) continue
    const prefix = clause.slice(0, change.index)
    if (/[不没无勿莫约]$/u.test(prefix)) continue
    const value = quantity(change[2]) * (/^(缩短|减少|减去|删掉)$/u.test(change[1]) ? -1 : 1)
    const absolute = /[到为成]$/u.test(change[1])
    if (/(?:秒|s)/iu.test(change[3])) {
      if (!wholeDuration(prefix)) continue
      if (/^(?:的|用于|给|到|特写|镜头|转场|对白|空镜|停留|旁白|字幕)/u.test(clause.slice(change.index + change[0].length))) continue
      result.seconds = { absolute, value }
    } else if (Number.isInteger(value) && !/第.{1,4}镜|镜头\d+|每组|各自/u.test(prefix)) {
      result.shots = { absolute, value }
    }
  }
  return result
}

function promptTiming(prompt: string) {
  const text = prompt.normalize('NFKC')
  const duration = /(?:本组|总长|总计|总时长|整体时长|总时间|全片时长|视频时长)\s*(?:[:为]\s*)?(\d{1,4}(?:\.\d+)?)\s*(?:秒|s\b)/iu.exec(text)
  const summary = /(\d{1,4}(?:\.\d+)?)\s*(?:秒|s)\s*(?:[,、/|]\s*)?(\d{1,3})\s*(?:个?镜头|镜)(?!头?内)/iu.exec(text)
  const count = /(?:本组|镜头数|共)\s*(?:[:为]\s*)?(\d{1,3})\s*(?:个?镜头|镜)(?!头?内)/iu.exec(text)
  const headings = text.split(/\r?\n/u).filter(line =>
    /^[#>*【[(\s-]*(?:(?:shot|镜头)\s*\d{1,3}|第\s*\d{1,3}\s*镜)\s*(?:[:|】\])(·.、-]|\d+\s*(?:秒|s)?\s*[-至–—~]|$)/iu.test(line))
  const spans = headings.map(line =>
    /(\d{1,4}(?:\.\d+)?)\s*(?:秒|s)?\s*(?:至|到|[-–—~])\s*(\d{1,4}(?:\.\d+)?)\s*(?:秒|s\b)/iu.exec(line))
  let end: number | undefined
  if (spans.length && spans.every(span => span !== null) && Number(spans[0][1]) === 0 &&
      spans.every((span, i) => Number(span[2]) > Number(span[1]) && (!i || Number(span[1]) === Number(spans[i - 1][2])))) {
    end = Number(spans.at(-1)?.[2])
  }
  return {
    seconds: duration ? Number(duration[1]) : summary ? Number(summary[1]) : end,
    shots: count ? Number(count[1]) : summary ? Number(summary[2]) : headings.length || undefined,
    end, headings: headings.length, timed: spans.some(Boolean),
  }
}

function expected(change?: Change, previous?: number) {
  if (!change) return
  if (change.absolute) return change.value
  if (previous !== undefined) return Math.round((previous + change.value) * 1000) / 1000
}

/** Anchor increases to the original timing, even when an assistant writes twice in one turn. */
export function checkPromptTiming(request: string, original: string, proposed: string) {
  const changes = requestedTiming(request)
  if (!changes.seconds && !changes.shots) return
  const before = promptTiming(original)
  const after = promptTiming(proposed)
  const seconds = expected(changes.seconds, before.seconds)
  const shots = expected(changes.shots, before.shots)
  const errors: string[] = []
  if (seconds !== undefined) {
    if (after.seconds !== seconds) errors.push('目标总时长为 ' + seconds + ' 秒，草稿' +
      (after.seconds === undefined ? '未注明总时长' : '为 ' + after.seconds + ' 秒'))
    else if ((before.end !== undefined || after.timed) && after.end !== seconds)
      errors.push('请让逐镜时间从 0 秒排到 ' + seconds + ' 秒，并与总时长一致')
  }
  if (shots !== undefined) {
    if (after.shots !== shots) errors.push('目标为 ' + shots + ' 镜，草稿' +
      (after.shots === undefined ? '未注明镜数' : '为 ' + after.shots + ' 镜'))
    else if ((before.headings || after.headings) && after.headings !== shots)
      errors.push('应有 ' + shots + ' 镜，实际列出了 ' + after.headings + ' 镜')
  }
  if (errors.length) throw new CanvasOperationRejected('未写入节点。' + errors.join('。') + '。请按用户要求修正完整提示词后重新提交。', 'prompt_timing_mismatch')
}
