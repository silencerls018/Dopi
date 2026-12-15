import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { SearchQuery } from 'prosemirror-search'
import { promptInlineDecoration } from './promptDisplayDecoration'
import {
  promptTextDisplayColor,
  readPromptTextColorRules,
  ruleAppliesToSurface,
  subscribePromptTextColorRules,
  type PromptTextColorRule,
  type PromptTextColorSurface,
} from './promptTextColorPreference'

export type PromptTextColorRange = { from: number; to: number; color: string; ruleId: string }

type CandidateRange = PromptTextColorRange & { priority: number; ruleOrder: number }

const WORD_CHARACTER = /[\p{L}\p{N}_]/u

function isWholeWord(text: string, from: number, to: number): boolean {
  return (!text[from - 1] || !WORD_CHARACTER.test(text[from - 1]))
    && (!text[to] || !WORD_CHARACTER.test(text[to]))
}

function findLiteral(text: string, needle: string, from: number, caseSensitive: boolean): number {
  if (caseSensitive) return text.indexOf(needle, from)
  return text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase(), from)
}

function collectTextCandidates(
  text: string,
  rules: readonly PromptTextColorRule[],
  surface?: PromptTextColorSurface,
): CandidateRange[] {
  const ranges: CandidateRange[] = []
  rules.forEach((rule, ruleOrder) => {
    if (!rule.enabled || !ruleAppliesToSurface(rule, surface)) return
    if (rule.kind === 'keyword') {
      if (!rule.text) return
      let cursor = 0
      while (cursor < text.length) {
        const marker = findLiteral(text, rule.text, cursor, rule.caseSensitive)
        if (marker < 0) break
        const to = marker + rule.text.length
        if (!rule.wholeWord || isWholeWord(text, marker, to)) {
          ranges.push({ from: marker, to, color: rule.color, ruleId: rule.id, priority: rule.priority, ruleOrder })
        }
        cursor = Math.max(to, cursor + 1)
      }
      return
    }
    if (rule.kind === 'regexp') {
      if (!rule.pattern) return
      let regexp: RegExp
      try {
        regexp = new RegExp(rule.pattern, `gu${rule.caseSensitive ? '' : 'i'}`)
      } catch {
        return
      }
      for (const match of text.matchAll(regexp)) {
        const from = match.index
        const to = from + match[0].length
        if (to <= from) continue
        ranges.push({ from, to, color: rule.color, ruleId: rule.id, priority: rule.priority, ruleOrder })
      }
      return
    }
    if (!rule.start) return
    let cursor = 0
    while (cursor < text.length) {
      const marker = findLiteral(text, rule.start, cursor, rule.caseSensitive)
      if (marker < 0) break
      const contentStart = marker + rule.start.length
      const endMarker = rule.end ? findLiteral(text, rule.end, contentStart, rule.caseSensitive) : -1
      const from = rule.includeStart ? marker : contentStart
      const to = endMarker >= 0
        ? endMarker + (rule.includeEnd ? rule.end.length : 0)
        : text.length
      if (to > from) {
        ranges.push({ from, to, color: rule.color, ruleId: rule.id, priority: rule.priority, ruleOrder })
      }
      cursor = Math.max(
        endMarker >= 0 ? endMarker + rule.end.length : text.length,
        contentStart,
        cursor + 1,
      )
    }
  })
  return ranges
}

function subtractOccupied(range: CandidateRange, occupied: Array<{ from: number; to: number }>): CandidateRange[] {
  let fragments = [range]
  for (const blocker of occupied) {
    const next: CandidateRange[] = []
    for (const fragment of fragments) {
      if (blocker.to <= fragment.from || blocker.from >= fragment.to) {
        next.push(fragment)
        continue
      }
      if (blocker.from > fragment.from) next.push({ ...fragment, to: blocker.from })
      if (blocker.to < fragment.to) next.push({ ...fragment, from: blocker.to })
    }
    fragments = next
    if (fragments.length === 0) break
  }
  return fragments
}

function resolveCandidateRanges(candidates: readonly CandidateRange[]): PromptTextColorRange[] {
  const accepted: CandidateRange[] = []
  const occupied: Array<{ from: number; to: number }> = []
  const ordered = [...candidates].sort((left, right) =>
    right.priority - left.priority || left.ruleOrder - right.ruleOrder || left.from - right.from,
  )
  for (const candidate of ordered) {
    const fragments = subtractOccupied(candidate, occupied)
    accepted.push(...fragments)
    occupied.push(...fragments.map(({ from, to }) => ({ from, to })))
  }
  return accepted
    .sort((left, right) => left.from - right.from || left.to - right.to)
    .map(({ from, to, color, ruleId }) => ({ from, to, color, ruleId }))
}

export function findPromptTextColorRanges(
  text: string,
  rules: readonly PromptTextColorRule[],
  surface?: PromptTextColorSurface,
): PromptTextColorRange[] {
  return resolveCandidateRanges(collectTextCandidates(text, rules, surface))
}

export function validatePromptTextColorRule(rule: PromptTextColorRule): 'empty' | 'invalid-regexp' | null {
  if (rule.kind === 'range') return rule.start ? null : 'empty'
  if (rule.kind === 'keyword') return rule.text ? null : 'empty'
  if (!rule.pattern) return 'empty'
  try {
    new SearchQuery({ search: rule.pattern, regexp: true, caseSensitive: rule.caseSensitive })
    new RegExp(rule.pattern, 'u')
    return null
  } catch {
    return 'invalid-regexp'
  }
}

function textBlockProjection(node: ProseMirrorNode, blockPosition: number): { text: string; boundaries: number[] } {
  let text = ''
  const boundaries: number[] = []
  node.descendants((child, relativePosition) => {
    if (!child.isText || !child.text) return true
    const offset = text.length
    const absoluteStart = blockPosition + 1 + relativePosition
    text += child.text
    for (let index = 0; index <= child.text.length; index += 1) {
      boundaries[offset + index] = absoluteStart + index
    }
    return false
  })
  return { text, boundaries }
}

function collectSearchCandidates(
  state: EditorState,
  from: number,
  to: number,
  rules: readonly PromptTextColorRule[],
  surface: PromptTextColorSurface,
): CandidateRange[] {
  const candidates: CandidateRange[] = []
  rules.forEach((rule, ruleOrder) => {
    if (!rule.enabled || !ruleAppliesToSurface(rule, surface) || rule.kind === 'range') return
    const search = rule.kind === 'keyword' ? rule.text : rule.pattern
    if (!search) return
    const query = new SearchQuery({
      search,
      regexp: rule.kind === 'regexp',
      caseSensitive: rule.caseSensitive,
      wholeWord: rule.kind === 'keyword' && rule.wholeWord,
      literal: true,
    })
    if (!query.valid) return
    let cursor = from
    while (cursor < to) {
      const result = query.findNext(state, cursor, to)
      if (!result) break
      if (result.to > result.from) {
        candidates.push({
          from: result.from,
          to: result.to,
          color: rule.color,
          ruleId: rule.id,
          priority: rule.priority,
          ruleOrder,
        })
      }
      cursor = Math.max(result.to, result.from + 1)
    }
  })
  return candidates
}

function buildBlockDecorations(
  state: EditorState,
  node: ProseMirrorNode,
  position: number,
  rules: readonly PromptTextColorRule[],
  surface: PromptTextColorSurface,
): Decoration[] {
  const projection = textBlockProjection(node, position)
  const rangeRules = rules.filter((rule) => rule.kind === 'range')
  const candidates: CandidateRange[] = collectTextCandidates(projection.text, rangeRules, surface).flatMap((range) => {
    const from = projection.boundaries[range.from]
    const to = projection.boundaries[range.to]
    return Number.isFinite(from) && Number.isFinite(to) && to > from ? [{ ...range, from, to }] : []
  })
  candidates.push(...collectSearchCandidates(state, position + 1, position + node.content.size + 1, rules, surface))
  return resolveCandidateRanges(candidates).map((range) => promptInlineDecoration(range.from, range.to, {
    style: `color: ${promptTextDisplayColor(range.color)}`,
    'data-prompt-color-rule': range.ruleId,
  }))
}

function buildAllDecorations(state: EditorState, surface: PromptTextColorSurface): DecorationSet {
  const rules = readPromptTextColorRules()
  if (!rules.some((rule) => rule.enabled && ruleAppliesToSurface(rule, surface) && validatePromptTextColorRule(rule) === null)) {
    return DecorationSet.empty
  }
  const decorations: Decoration[] = []
  state.doc.descendants((node, position) => {
    if (node.isTextblock) decorations.push(...buildBlockDecorations(state, node, position, rules, surface))
  })
  return DecorationSet.create(state.doc, decorations)
}

function changedRangesInFinalDocument(transaction: Transaction): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = []
  const docSize = transaction.doc.content.size
  transaction.mapping.maps.forEach((stepMap, index) => {
    stepMap.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      const remaining = transaction.mapping.slice(index + 1)
      const mappedFrom = remaining.map(newFrom, -1)
      const mappedTo = remaining.map(newTo, 1)
      ranges.push({
        from: Math.max(0, Math.min(mappedFrom, mappedTo) - 1),
        to: Math.min(docSize, Math.max(mappedFrom, mappedTo) + 1),
      })
    })
  })
  return ranges
}

function updateChangedBlocks(
  transaction: Transaction,
  previous: DecorationSet,
  state: EditorState,
  surface: PromptTextColorSurface,
): DecorationSet {
  const changedRanges = changedRangesInFinalDocument(transaction)
  if (changedRanges.length === 0) return buildAllDecorations(state, surface)
  const rules = readPromptTextColorRules()
  let next = previous.map(transaction.mapping, transaction.doc)
  const affected: Array<{ from: number; to: number; decorations: Decoration[] }> = []
  state.doc.descendants((node, position) => {
    if (!node.isTextblock) return
    const blockFrom = position
    const blockTo = position + node.nodeSize
    if (!changedRanges.some((range) => range.to >= blockFrom && range.from <= blockTo)) return
    affected.push({
      from: blockFrom,
      to: blockTo,
      decorations: buildBlockDecorations(state, node, position, rules, surface),
    })
  })
  for (const block of affected) {
    const stale = next.find(block.from, block.to)
    if (stale.length) next = next.remove(stale)
    if (block.decorations.length) next = next.add(state.doc, block.decorations)
  }
  return next
}

type PromptTextColorHighlightOptions = { surface: PromptTextColorSurface }

export const promptTextColorHighlightPluginKey = new PluginKey<DecorationSet>('promptTextColorHighlight')

export function createPromptTextColorHighlightPlugin(
  surface: PromptTextColorSurface = 'creation',
  pluginKey: PluginKey<DecorationSet> = promptTextColorHighlightPluginKey,
): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: pluginKey,
    state: {
      init: (_config, state) => buildAllDecorations(state, surface),
      apply: (transaction, previous, _oldState, state) => {
        if (transaction.getMeta(pluginKey) === 'rules-changed') return buildAllDecorations(state, surface)
        if (!transaction.docChanged) return previous
        return updateChangedBlocks(transaction, previous, state, surface)
      },
    },
    props: {
      decorations(state) {
        return pluginKey.getState(state) ?? DecorationSet.empty
      },
    },
    view(editorView) {
      const unsubscribe = subscribePromptTextColorRules(() => {
        editorView.dispatch(editorView.state.tr.setMeta(pluginKey, 'rules-changed'))
      })
      return {
        destroy() {
          unsubscribe()
        },
      }
    },
  })
}

/** Display-only colors. The configured surface controls each rule's scope. */
export const PromptTextColorHighlight = Extension.create<PromptTextColorHighlightOptions>({
  name: 'promptTextColorHighlight',
  addOptions() {
    return { surface: 'creation' }
  },
  addProseMirrorPlugins() {
    return [createPromptTextColorHighlightPlugin(
      this.options.surface,
      new PluginKey<DecorationSet>(`promptTextColorHighlight:${this.options.surface}`),
    )]
  },
})
