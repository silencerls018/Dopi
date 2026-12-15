import type { CanvasChatQuestion } from '../../../../electron/shared/canvasChat'

// A few clients return a written choice list instead of invoking the question tool.
// Recover only a direct invitation and its adjacent list at the end of a completed reply.
export function canvasReplyChoices(text: string, canvasId: string): { question: CanvasChatQuestion; body: string } | undefined {
  const lines = text.trimEnd().split(/\r?\n/u)
  const clean = (line: string) => line.trim().replace(/\*\*|__/gu, '')
  const invitation = (line: string) => line.length <= 600 && /(?:请(?:你)?选(?:择)?|你(?:想|要|希望|倾向|更喜欢)|你选|选哪|用哪|指哪|which (?:one|option|would)|please choose|would you (?:like|prefer))/iu.test(line)
    && /[？?：:]$|请选择[。！!]?$|please choose[.!]?$/iu.test(line)
  const option = /^\s*(?:[-*•]\s+|[（(]?(?:[A-Fa-f]|[1-9]\d*)[.、)）:：]\s*)(\S.*)$/u
  let end = lines.length
  const last = clean(lines[end - 1])
  const either = /^(?:请问[，, ]*)?你(?:是想|是指|指的是|更喜欢|希望|要我|想要|想|要)(.{1,100}?)[，,]?\s*还是\s*(.{1,100}?)[？?]$/u.exec(last)
  const trailingPrompt = either || invitation(last) ? clean(lines[--end]) : ''
  const choices: string[] = []
  while (end > 0) {
    if (!lines[end - 1].trim()) { end--; continue }
    const match = option.exec(lines[end - 1])
    if (!match) break
    choices.unshift(clean(match[1]))
    end--
  }
  if (!choices.length && either) choices.push(either[1].trim(), either[2].trim())
  if (choices.length < 2 || choices.length > 6 || new Set(choices).size !== choices.length ||
      choices.some(choice => choice.length > 100 || /[`<>]|\]\(/u.test(choice))) return
  const prompt = trailingPrompt || (end && invitation(clean(lines[end - 1])) ? clean(lines[--end]) : '')
  if (!prompt || lines.slice(0, end).filter(line => /^\s*(?:```|~~~)/u.test(line)).length % 2) return
  return { body: lines.slice(0, end).join('\n').trimEnd(), question: {
    id: crypto.randomUUID(), originCanvasId: canvasId, prompt,
    options: choices.map((label, i) => ({ id: 'choice-' + (i + 1), label, value: label })),
  } }
}
