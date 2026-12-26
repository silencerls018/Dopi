import type { BreakdownRequest, BreakdownSource } from './canvasBreakdownRequest'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'

const chatScript: BreakdownSource = { attachmentId: 'chat-script', title: '聊天剧本' }
const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase()
const number = '[一二两三四五六七八九十\\d]+'
const ordinal = new RegExp('第\\s*(' + number + ')\\s*[份个篇]', 'gu')
const indexReply = new RegExp('^第?\\s*(' + number + ')\\s*[份个篇]?$', 'u')
const mentionsSource = new RegExp(ordinal.source + '|粘贴|\\.[a-z0-9]{2,10}\\b', 'iu')
const pasted = /(?:刚才|聊天|我)?粘贴的?(?:剧本|正文|文本)?/u

function sourceIndex(raw: string) {
  if (/^\d+$/u.test(raw)) return Number(raw) - 1
  const digits = '一二三四五六七八九'
  const value = raw.replace('两', '二')
  if (value.length === 1 && value !== '十') return digits.indexOf(value)
  const tens = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(value)
  if (!tens) return -1
  return (tens[1] ? digits.indexOf(tens[1]) + 1 : 1) * 10 + (tens[2] ? digits.indexOf(tens[2]) : -1)
}

function replyChoices(answer: string, sources: BreakdownSource[]) {
  const reply = normalize(answer)
  const text = reply.replace(/^(?:请|选择|就用|选|用|拆)+\s*/u, '').replace(/[吧。!]+$/u, '')
    .replace(/^[「《“"](.+)[」》”"]$/u, '$1')
  const named = sources.filter(item => [item.title, item.attachmentId, item.sourceNodeId].some(value =>
    value && (normalize(value) === reply || normalize(value) === text)))
  if (named.length) return named
  const index = indexReply.exec(text)
  if (index) return [sources[sourceIndex(index[1])]].filter(Boolean)
  if (text && text.match(pasted)?.[0] === text) return sources.filter(item => item.attachmentId === chatScript.attachmentId)
  return []
}

export function isBreakdownSourceReply(answer: string, sources: BreakdownSource[]) {
  return replyChoices(answer, sources).length > 0
}

export function sourceRequired(sources: BreakdownSource[]) {
  return { status: 'source_required' as const, sources,
    guide: '只问「这次拆哪一份剧本？」并按原顺序列出编号和名称。等用户选择后再 start，不要自行切换来源。' }
}

// Only the user's command can disambiguate sources. Tool parameters, script
// dialogue and the order of a later turn's historical handles cannot.
export function namedInCommand(command: string, sources: BreakdownSource[]) {
  const text = normalize(command)
  const choices = sources.filter(item => {
    const name = normalize(item.title)
    if (item.attachmentId === chatScript.attachmentId && pasted.test(text)) return true
    const index = text.indexOf(name)
    if (!name || index < 0) return false
    // A file named “稿.txt” must not match “定稿.txt”.
    if (index && !/(?:[^\p{L}\p{N}_.-]|用|选|拆|把|按|将|从|附件|文件|节点|剧本|文档|的)$/u.test(text.slice(0, index))) return false
    if (/^[a-z0-9_.-]/iu.test(text.slice(index + name.length))) return false
    return /\.[a-z0-9]+$/iu.test(name) || /[「《“"]|节点/u.test(text)
  })
  for (const match of text.matchAll(ordinal)) {
    const item = sources[sourceIndex(match[1])]
    if (!item) return []
    if (!choices.includes(item)) choices.push(item)
  }
  return choices
}

/** Revalidate an earlier choice against this turn's readable documents. */
export function canvasBreakdownSource(request: BreakdownRequest, current: BreakdownSource[], prior: BreakdownSource[]) {
  if (request.sources) {
    const choices = replyChoices(request.command, request.sources)
    if (choices.length !== 1) return sourceRequired(request.sources)
    const chosen = choices[0]
    if (chosen.sourceNodeId || chosen.attachmentId === chatScript.attachmentId && request.script) return chosen
    const matches = [...current, ...prior].filter(item => item.title === chosen.title)
    const exact = matches.filter(item => item.attachmentId === chosen.attachmentId)
    if (exact.length === 1) return exact[0]
    if (matches.length === 1 && request.sources.filter(item => item.title === chosen.title).length === 1) return matches[0]
    throw new CanvasOperationRejected('无法唯一定位上次选择的剧本，请单独附加要拆解的文件。', 'analysis_source_missing')
  }
  const sources = request.script ? [...current, chatScript] : current
  if (sources.length) {
    const named = namedInCommand(request.command, sources)
    if (named.length === 1) return named[0]
    if (sources.length === 1 && !mentionsSource.test(request.command)) return sources[0]
    return sourceRequired(sources)
  }
  const named = namedInCommand(request.command, prior)
  if (named.length === 1) return named[0]
  if (named.length > 1) return sourceRequired(named)
  if (mentionsSource.test(request.command))
    throw new CanvasOperationRejected('找不到指定的剧本，请重新附加文件或粘贴正文。', 'analysis_source_missing')
  return undefined
}
