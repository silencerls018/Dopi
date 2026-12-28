import { chatText } from '../../../../electron/shared/canvasChatCopy'
// Some providers serialize a tool request into the reply text. Only real tool
// events establish execution. Keep quoted Markdown and user-provided examples intact.
export const incompleteCanvasReply = '这一步没有返回处理结果。'

export function incompleteReplyText(text: string, independent: boolean) {
  if (independent && !text.trim()) return chatText('独立任务未执行工具指令，助手没返回正文。请重发。', 'No tool ran and the assistant returned no text. Resend the message.')
  return [text, incompleteCanvasReply].filter(Boolean).join('\n\n')
}

const dsml = '<\\s*(?:[|｜]\\s*){1,2}DSML(?:\\s*[|｜]){1,2}\\s*(?:function_calls|tool_calls|calls)\\s*>'
const dsmlClose = /<\s*\/\s*(?:[|｜]\s*){1,2}DSML(?:\s*[|｜]){1,2}\s*(?:function_calls|tool_calls|calls)\s*>/giu
const xmlNames = ['tool_search', 'tool_describe', 'tool_call', 'tool_calls', 'function_calls']
const xmlOpen = '<\\s*(' + xmlNames.join('|') + ')(?=[\\s/>])[^<>]*>'
const partialXmlAttribute = new RegExp('^<\\s*(?:' + xmlNames.join('|') + ')\\s+[^<>]*$', 'iu')
const xmlClosers = new Map(xmlNames.map(name => [name, new RegExp('<\\s*/\\s*' + name + '\\s*>', 'giu')]))
const tokens = new RegExp('^ {0,3}(`{3,}|~{3,})([^\\n]*)|^(?: {0,3}>| {4}|\\t)[^\\n]*|(`+)|(' + dsml + '|' + xmlOpen + ')', 'gimu')
const openTags = [...xmlNames.map(name => '<' + name + '>'), '<|dsml|calls>', '<|dsml|function_calls>', '<|dsml|tool_calls>']

function isPartialOpening(fragment: string, streaming: boolean) {
  if (fragment.endsWith('>')) return false
  const partial = fragment.replace(/\s/gu, '').replace(/[|｜]+/gu, '|').toLowerCase()
  if (!streaming && !/^<(?:tool_|function_calls|\|dsml\|)/u.test(partial)) return false
  return openTags.some(tag => tag.startsWith(partial)) || partialXmlAttribute.test(fragment)
}

export function canvasToolReply(raw: string, streaming = false): { text: string; unfinished: boolean } {
  if (!raw.includes('<')) return { text: raw, unfinished: false }
  let fence = '', inlineTicks = 0, last = 0, visible = '', removed = false, protectedUntil = 0
  tokens.lastIndex = 0
  for (let token = tokens.exec(raw); token; token = tokens.exec(raw)) {
    if (token[1]) {
      const run = token[1]
      if (fence && run.startsWith(fence) && !token[2].trim()) fence = ''
      else if (!fence && !inlineTicks) fence = run
      continue
    }
    if (fence) continue
    if (token[3]) {
      if (!inlineTicks || inlineTicks === token[3].length) inlineTicks = inlineTicks ? 0 : token[3].length
      continue
    }
    if (inlineTicks || !token[4]) {
      protectedUntil = tokens.lastIndex
      continue
    }
    const name = token[5]?.toLowerCase()
    const closing = name ? xmlClosers.get(name)! : dsmlClose
    closing.lastIndex = tokens.lastIndex
    const selfClosing = !!name && token[4].endsWith('/>')
    const end = selfClosing ? null : closing.exec(raw)
    if (name && !selfClosing) {
      // Don't swallow prose that mentions a tag before the actual tool request.
      const body = raw.slice(tokens.lastIndex, end?.index).trimStart()
      if (body && !/^(?:[<{[]|oxlyc_|\w+\s*\()/u.test(body) && (!end || body.includes('<'))) continue
      if (!end && !body && !streaming && raw.slice(raw.lastIndexOf('\n', token.index - 1) + 1, token.index).trim()) continue
    }
    const before = raw.slice(last, token.index)
    if (!removed || before.trim()) visible += before
    if (!selfClosing && !end) return { text: visible.trimEnd(), unfinished: true }
    last = tokens.lastIndex = selfClosing ? tokens.lastIndex : closing.lastIndex
    removed = true
  }
  const tail = raw.slice(last)
  if (!fence && !inlineTicks) {
    const angle = tail.lastIndexOf('<')
    if (angle >= 0 && last + angle >= protectedUntil) {
      if (isPartialOpening(tail.slice(angle), streaming)) {
        const text = visible + tail.slice(0, angle)
        return { text: text.trim() ? text : '', unfinished: true }
      }
    }
  }
  const text = visible + tail
  return { text: removed && !text.trim() ? '' : text, unfinished: removed && !tail.trim() }
}
