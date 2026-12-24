import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { readVideoPromptSectionRules, videoPromptSectionEntries, type VideoPromptSectionRule } from './videoPromptSectionPreference'
export type { VideoPromptHeadingTone } from './videoPromptSectionPreference'

type Heading = Pick<VideoPromptSectionRule, 'tone' | 'color' | 'darkColor' | 'defaultCollapsed'> & {
  level: number
  ruleId: string
  label: string
  labelFrom: number
  labelTo: number
  inlineBodyFrom: number | null
}
const compiled = new WeakMap<readonly VideoPromptSectionRule[], Array<{ rule: VideoPromptSectionRule; level: number; pattern: RegExp }>>()
function matchers(rules: readonly VideoPromptSectionRule[]) {
  const cached = compiled.get(rules)
  if (cached) return cached
  const result = videoPromptSectionEntries(rules).filter(({ rule }) => rule.title.trim()).map(({ rule, level }) => {
    // Only {n} is special. User titles are literal text, never executable regular expressions.
    const title = rule.title.trim().split(/(\{n\}|\s*\/\s*|\s+|[：:])/u).map(part => {
      if (part === '{n}') return '\\s*\\d+'
      if (/^\s*\/\s*$/u.test(part)) return '\\s*/\\s*'
      if (/^\s+$/u.test(part)) return '\\s+'
      if (/^[：:]$/u.test(part)) return '[：:]\\s*'
      return part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    }).join('')
    const timing = rule.id === 'prompt-section-timed-shot' ? '(?:\\d+｜\\d+–\\d+秒)?' : ''
    return { rule, level, pattern: new RegExp(`^(${title}${timing})(?:\\*\\*)?\\s*(?:[：:]\\s*(.*))?$`, 'iu') }
  })
  compiled.set(rules, result)
  return result
}

/** Match a complete configured title at the start of a block; never alter its source text. */
export function readVideoPromptHeading(
  text: string, rules = readVideoPromptSectionRules(), ancestors: readonly string[] = [],
): Heading | null {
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
    const title = (match.input === rest ? '' : numbered) + match[1]
    return {
      ruleId: rule.id, tone: rule.tone, level, color: rule.color, darkColor: rule.darkColor, defaultCollapsed: rule.defaultCollapsed,
      label: title, labelFrom, labelTo: labelFrom + title.length,
      inlineBodyFrom: match[2] ? text.length - match[2].length : null,
    }
  }
  return null
}

export type VideoPromptSection = Heading & { from: number; headingEnd: number; contentEnd: number; end: number }

export function collectVideoPromptSections(doc: ProseMirrorNode, rules = readVideoPromptSectionRules()): VideoPromptSection[] {
  const sections: VideoPromptSection[] = []
  const active: VideoPromptSection[] = []
  const closeSections = (position: number, level = 0) => {
    while (active.length && active[active.length - 1].level >= level) active.pop()!.end = position
  }
  doc.descendants((node, position) => {
    if (node.type.name === 'horizontalRule' || node.type.name === 'codeBlock') {
      closeSections(position)
      return false
    }
    if (!node.isTextblock) return
    // An inline file chip occupies one document position and can be the entire heading body.
    const text = node.textBetween(0, node.content.size, '', '\uFFFC')
    const heading = readVideoPromptHeading(text, rules, active.map(section => section.ruleId))
    // Common words like “画面” also appear in ordinary notes. Only fold built-in
    // subheadings within a section or after an independently pasted timed shot.
    if (heading && (active.length || !heading.level || heading.tone === 'custom'
      || (heading.tone === 'shot' && heading.label.includes('｜')))) {
      const section = { ...heading, from: position, headingEnd: position + node.nodeSize,
        contentEnd: position + 1 + node.content.size, end: doc.content.size }
      closeSections(position, section.level)
      active.push(section)
      sections.push(section)
    } else if (node.type.name === 'heading') {
      closeSections(position)
    }
  })
  return sections
}
