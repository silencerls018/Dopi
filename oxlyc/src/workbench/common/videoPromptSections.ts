import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { readVideoPromptSectionRules, videoPromptSectionEntries, videoPromptSectionTitles, type VideoPromptSectionRule } from './videoPromptSectionPreference'
export type { VideoPromptHeadingTone } from './videoPromptSectionPreference'

type Heading = Pick<VideoPromptSectionRule, 'tone' | 'color' | 'darkColor' | 'defaultCollapsed'> & {
  level: number
  ruleId: string
  label: string
  labelFrom: number
  labelTo: number
  englishFrom: number | null
  englishTo: number | null
  inlineBodyFrom: number | null
}
const compiled = new WeakMap<readonly VideoPromptSectionRule[], Array<{ rule: VideoPromptSectionRule; level: number; pattern: RegExp }>>()
function matchers(rules: readonly VideoPromptSectionRule[]) {
  const cached = compiled.get(rules)
  if (cached) return cached
  const result = videoPromptSectionEntries(rules).filter(({ rule }) => rule.title.trim()).flatMap(({ rule, level }) => videoPromptSectionTitles(rule).map(titleText => {
    // Only {n} is special. User titles are literal text, never executable regular expressions.
    const title = titleText.trim().split(/(\{n\}|\s*\/\s*|\s+|[：:])/u).map(part => {
      if (part === '{n}') return '\\s*\\d+'
      if (/^\s*\/\s*$/u.test(part)) return '\\s*/\\s*'
      if (/^\s+$/u.test(part)) return '\\s+'
      if (/^[：:]$/u.test(part)) return '[：:]\\s*'
      return part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    }).join('')
    const bilingual = titleText.includes('/') ? '' : '(?:\\s*/\\s*[a-z0-9][^：:\\n]*?)?'
    // Shot numbering is a document convention. It never appears as a matching-pattern option in Settings.
    const shot = rule.tone === 'shot' && !rule.title.includes('{n}') ? `${title}\\s*\\d+\\s*/\\s*Shot\\s*\\d+|` : ''
    return { rule, level, pattern: new RegExp(`^(${shot}${title}${bilingual})(?:\\*\\*)?\\s*(?:[：:]\\s*(.*))?$`, 'iu') }
  }))
  compiled.set(rules, result)
  return result
}

/** Match a complete configured title at the start of a block; never alter its source text. */
export function readVideoPromptHeading(text: string, rules = readVideoPromptSectionRules(), ancestors: readonly string[] = []): Heading | null {
  const prefix = text.match(/^\s*(?:#{1,6}\s+)?(?:[-*+]\s+)?(?:\*\*)?/u)?.[0] ?? ''
  const labelFrom = prefix.length
  const rest = text.slice(labelFrom)
  const numbered = rest.match(/^\d+[.、)]\s*/u)?.[0] ?? ''
  const candidates = matchers(rules).map(matcher => {
    const match = matcher.pattern.exec(rest) ?? (numbered ? matcher.pattern.exec(rest.slice(numbered.length)) : null)
    return { ...matcher, match, parentRank: matcher.rule.parentId ? ancestors.lastIndexOf(matcher.rule.parentId) : -1 }
  }).filter(candidate => candidate.match).sort((a, b) => b.parentRank - a.parentRank)
  for (const { rule, level, match } of candidates) {
    if (!match) continue
    const isShot = rule.tone === 'shot'
    const title = isShot ? rest.replace(/\*\*\s*$/u, '').trimEnd() : (match.input === rest ? '' : numbered) + match[1]
    const labelTo = labelFrom + title.length
    const slash = title.indexOf('/')
    const english = slash >= 0 && /^\s*[a-z0-9]/iu.test(title.slice(slash + 1)) ? slash : -1
    const englishLength = english < 0 ? 0 : (isShot ? title.slice(english).split(/[：:]/u, 1)[0].length : title.length - english)
    return {
      ruleId: rule.id, tone: rule.tone, level, color: rule.color, darkColor: rule.darkColor, defaultCollapsed: rule.defaultCollapsed,
      label: title, labelFrom, labelTo,
      englishFrom: english < 0 ? null : labelFrom + english,
      englishTo: english < 0 ? null : labelFrom + english + englishLength,
      inlineBodyFrom: !isShot && match[2] ? text.length - match[2].length : null,
    }
  }
  return null
}

export type VideoPromptSection = Heading & { from: number; headingEnd: number; contentEnd: number; end: number }

export function collectVideoPromptSections(doc: ProseMirrorNode, rules = readVideoPromptSectionRules()): VideoPromptSection[] {
  const sections: VideoPromptSection[] = []
  const boundaries: number[] = []
  const active: VideoPromptSection[] = []
  doc.descendants((node, position) => {
    if (node.type.name === 'horizontalRule' || node.type.name === 'codeBlock') {
      boundaries.push(position)
      active.length = 0
      return false
    }
    if (!node.isTextblock) return
    const heading = readVideoPromptHeading(node.textContent, rules, active.map(section => section.ruleId))
    if (heading) {
      const section = { ...heading, from: position, headingEnd: position + node.nodeSize,
        contentEnd: position + 1 + node.content.size, end: doc.content.size }
      while (active.length && active[active.length - 1].level >= section.level) active.pop()
      active.push(section)
      sections.push(section)
    }
    else if (node.type.name === 'heading') boundaries.push(position)
  })
  const stack: VideoPromptSection[] = []
  for (const section of sections) {
    while (stack.length && stack[stack.length - 1].level >= section.level) stack.pop()!.end = section.from
    stack.push(section)
  }
  for (const section of sections) section.end = Math.min(section.end, boundaries.find(position => position > section.from) ?? doc.content.size)
  return sections
}
