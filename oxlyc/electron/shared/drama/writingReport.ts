import { dramaHeadingLanguage } from './promptLanguage'

// Match standalone writer reports, never a mention inside a prompt or a model parameter.
const reportHeading = /^(?:[\w-]+\s+)?(?:(?:写词|提示词|输出|成品|规则|合规|交付|最终|内部)?自检(?:报告|清单|结果|说明|与说明|与交付说明)?|交付(?:说明|检查|备注)|字数统计|self[- ]check|delivery notes?|character counts?)$/iu
const reportItem = /^(?:文本与负向|未交付项)\s*[:：]|^(?:字数|字符数|字数统计)\s*[:：]\s*(?:正向|负向|正文|正面|英文|中文|prompt|\d+\s*(?:字|字符))/iu
const titledBullet = /^\s*[-*•]\s+[^：:\n]{1,24}[：:]/u
const auditBullet = /^\s*[-*•]\s+(?:模型路线|选型依据|外观与着装|身份与服装)\s*[：:]/u
const divider = /^\s*(?:={3,}|-{3,}|\*{3,})\s*$/u

export function writingReportStarts(lines: string[]): Set<number> {
  const starts = new Set<number>()
  let executionHeading: number | undefined
  for (const [index, line] of lines.entries()) {
    const text = line.trim().replace(/^#{1,6}\s*|^[-*•]\s+/u, '').replace(/\*\*|__/gu, '')
      .replace(/^(?:step\s*)?(?:\d+|[一二三四五六七八九十]+)\s*[.、)）—-]\s*/iu, '')
    const label = text.split(/[：:]/u, 1)[0].replace(/[【】]/gu, '').replace(/\s*[（(][^()（）]*[）)]$/u, '').trim()
    // “执行要点” can also introduce real image instructions. Only recognise it
    // as a report when the same list contains an explicit writer audit item.
    if (label === '执行要点' && !/[：:]\s*\S/u.test(text)) {
      executionHeading = index
      continue
    }
    const heading = reportHeading.test(label)
    if (heading || reportItem.test(text)) {
      // With no title, only rewind over known audit items. A preceding
      // exclusion such as "- Hands: extra fingers" still belongs to the prompt.
      let first = executionHeading ?? index
      if (!heading && executionHeading === undefined) {
        while (first > 0 && auditBullet.test(lines[first - 1])) first--
      }
      starts.add(first)
      executionHeading = undefined
    }
    if (text && !divider.test(line) && !titledBullet.test(line)) executionHeading = undefined
  }
  return starts
}

// Legacy JSON fields and saved Skill drafts may contain a report in either language.
export function withoutWritingReport(text: string): string {
  const lines = text.split(/\r?\n/u)
  const reports = writingReportStarts(lines)
  if (!reports.size) return text
  const kept: string[] = []
  let skipping = false
  for (const [index, line] of lines.entries()) {
    if (reports.has(index)) {
      while (kept.length && (!kept.at(-1)!.trim() || divider.test(kept.at(-1)!))) kept.pop()
      skipping = true
    } else if (skipping && dramaHeadingLanguage(line.split(/[：:]/u, 1)[0])) {
      skipping = false
    }
    if (!skipping) kept.push(line)
  }
  return kept.join(text.includes('\r\n') ? '\r\n' : '\n')
}

export function cleanWritingFields(fields: { prompt: string; negativePrompt?: string; editPrompt?: string }, assetName: string) {
  const prompt = withoutWritingReport(fields.prompt)
  if (!prompt.trim()) throw new Error('缺少完整提示词：' + assetName)
  const negativePrompt = fields.negativePrompt && withoutWritingReport(fields.negativePrompt)
  const editPrompt = fields.editPrompt && withoutWritingReport(fields.editPrompt)
  return { prompt, ...(negativePrompt?.trim() && { negativePrompt }), ...(editPrompt?.trim() && { editPrompt }) }
}
