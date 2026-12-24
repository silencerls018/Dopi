type PromptFields = { prompt: string; negativePrompt?: string }

const exclusion = /(?:^|\r?\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*|__|【)?(?:negative prompt|负向提示词|反向提示词|负面提示词)(?:\*\*|__|】)?[ \t]*(?:[:：][ \t]*(?:\*\*|__)?|\r?\n)|(?:^|\s)--no[ \t]+/giu

/** A legacy project may store exclusions separately, inline, or both. Never rewrite the body itself. */
export function imagePromptBody({ prompt, negativePrompt }: PromptFields): string {
  const extra = negativePrompt?.trim()
  if (!extra || prompt.trim() === extra) return prompt
  const [prefix] = extra.matchAll(exclusion)
  const labelled = prefix?.index === 0
  const content = labelled ? extra.slice(prefix[0].length).trim() : extra
  if (!content) return prompt
  for (const match of prompt.matchAll(exclusion)) {
    const tail = prompt.slice(match.index + match[0].length).trim()
    if (tail === content || tail.startsWith(content + '\n') || tail.startsWith(content + '\r\n') ||
        /--no\s/iu.test(match[0]) && tail.split(/\s+--/u, 1)[0] === content) return prompt
  }
  const newline = prompt.includes('\r\n') ? '\r\n' : '\n'
  return prompt + newline.repeat(2) + (labelled ? '' : 'Negative prompt: ') + negativePrompt
}
