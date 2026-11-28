import { Extension } from '@tiptap/core'
import { AllSelection, Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import i18n from 'i18next'
import { collectVideoPromptSections, readVideoPromptHeading, type VideoPromptSection } from './videoPromptSections'
import { subscribeVideoPromptSectionRules } from './videoPromptSectionPreference'
import './videoPromptHeadingHighlight.css'
import { promptBlockDecoration, promptInlineDecoration } from './promptDisplayDecoration'

export type { VideoPromptHeadingTone } from './videoPromptSections'
export const getVideoPromptHeadingTone = (text: string) => readVideoPromptHeading(text)?.tone ?? null

type HeadingState = { sections: VideoPromptSection[]; collapsed: ReadonlySet<number>; decorations: DecorationSet }
type FoldAction = { toggle?: number; reveal?: number[]; refresh?: boolean }
export const videoPromptHeadingHighlightPluginKey = new PluginKey<HeadingState>('videoPromptHeadingHighlight')

function hiddenStart(section: VideoPromptSection): number {
  return section.inlineBodyFrom === null ? section.headingEnd : section.from + 1 + section.inlineBodyFrom
}

function toggle(view: EditorView, position: number): void {
  const plugin = videoPromptHeadingHighlightPluginKey.getState(view.state)
  const section = plugin?.sections.find(item => item.from === position)
  if (!section) return
  const transaction = view.state.tr.setMeta(videoPromptHeadingHighlightPluginKey, { toggle: position } satisfies FoldAction)
  if (!plugin?.collapsed.has(position) && view.state.selection.to > hiddenStart(section) && view.state.selection.from < section.end) {
    transaction.setSelection(TextSelection.near(view.state.doc.resolve(section.from + 1 + section.labelTo)))
  }
  view.dispatch(transaction)
  view.dom.querySelector<HTMLButtonElement>(`[data-prompt-fold="${position}"]`)?.focus({ preventScroll: true })
}

function buildDecorations(state: EditorState, sections: VideoPromptSection[], collapsed: ReadonlySet<number>): DecorationSet {
  const decorations: Decoration[] = []
  const folded = sections.filter(section => collapsed.has(section.from))
  for (const section of sections) {
    const { from, labelFrom, labelTo, tone, level } = section
    decorations.push(promptBlockDecoration(from, section.headingEnd, {
      class: `workbench-editor__prompt-heading workbench-editor__prompt-heading--${tone}`,
      'data-video-prompt-heading': tone,
      'data-prompt-level': String(level),
      'data-prompt-section-rule': section.ruleId,
      style: `--video-prompt-color-light: ${section.color}; --video-prompt-color-dark: ${section.darkColor}; --video-prompt-indent: min(${Math.max(1, level) * 24}px, 25%)`,
    }))
    decorations.push(promptInlineDecoration(from + 1 + labelFrom, from + 1 + labelTo, { class: 'video-prompt-heading__label' }))
    if (labelFrom) decorations.push(promptInlineDecoration(from + 1, from + 1 + labelFrom, { class: 'video-prompt-heading__syntax' }))
    if (section.englishFrom !== null && section.englishTo !== null) {
      decorations.push(promptInlineDecoration(from + 1 + section.englishFrom, from + 1 + section.englishTo, { class: 'video-prompt-heading__english' }))
      decorations.push(promptInlineDecoration(from + 1 + section.englishFrom, from + 2 + section.englishFrom, { class: 'video-prompt-heading__syntax' }))
    }
    const suffixEnd = section.inlineBodyFrom === null ? section.contentEnd : from + 1 + section.inlineBodyFrom
    if (suffixEnd > from + 1 + labelTo) decorations.push(promptInlineDecoration(from + 1 + labelTo, suffixEnd, { class: 'video-prompt-heading__syntax' }))
    if (section.inlineBodyFrom !== null) decorations.push(promptInlineDecoration(from + 1 + section.inlineBodyFrom, section.contentEnd, {
      class: collapsed.has(from) ? 'video-prompt-heading__hidden' : 'video-prompt-heading__inline-body',
    }))
    if (folded.some(parent => parent.from !== from && from >= parent.headingEnd && from < parent.end)) continue
    const isCollapsed = collapsed.has(from)
    decorations.push(Decoration.widget(from + 1, view => {
      const button = document.createElement('button')
      button.type = 'button'
      button.contentEditable = 'false'
      button.className = 'video-prompt-heading__toggle'
      button.dataset.promptFold = String(from)
      button.setAttribute('aria-expanded', String(!isCollapsed))
      button.setAttribute('aria-label', i18n.t(isCollapsed ? 'generationCommon.composer.expandPromptSection' : 'generationCommon.composer.collapsePromptSection', { title: section.label }))
      button.onpointerdown = event => event.stopPropagation()
      button.onmousedown = event => { event.preventDefault(); event.stopPropagation() }
      button.onclick = event => { event.preventDefault(); event.stopPropagation(); toggle(view, from) }
      button.onkeydown = event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault()
          event.stopPropagation()
          view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
          view.focus()
        }
      }
      return button
    }, { side: -1, key: `prompt-fold:${from}:${isCollapsed}:${section.label}:${i18n.language}`, ignoreSelection: true, stopEvent: () => true, promptDisplay: { kind: 'widget', attrs: { class: 'video-prompt-heading__toggle', 'aria-expanded': String(!isCollapsed) } } }))
  }
  let sectionIndex = -1
  state.doc.descendants((node, position) => {
    if (node.isBlock && folded.some(section => position >= section.headingEnd && position + node.nodeSize <= section.end)) {
      decorations.push(promptBlockDecoration(position, position + node.nodeSize, { class: 'video-prompt-heading__hidden' }))
      return false
    }
    if (node.isTextblock && sections.length && !node.content.size) {
      decorations.push(promptBlockDecoration(position, position + node.nodeSize, { class: 'video-prompt-heading__gap' }))
    } else if (node.isTextblock) {
      while (sectionIndex + 1 < sections.length && sections[sectionIndex + 1].from <= position) sectionIndex++
      const previous = sections[sectionIndex]
      if (previous && previous.from !== position && position < previous.end) decorations.push(promptBlockDecoration(position, position + node.nodeSize, {
        class: 'video-prompt-heading__body', style: `--video-prompt-indent: min(${Math.max(1, previous.level) * 24}px, 25%)`,
      }))
    }
    return true
  })
  return DecorationSet.create(state.doc, decorations)
}

export function createVideoPromptHeadingHighlightPlugin(): Plugin<HeadingState> {
  return new Plugin<HeadingState>({
    key: videoPromptHeadingHighlightPluginKey,
    state: {
      init: (_config, state) => {
        const sections = collectVideoPromptSections(state.doc)
        const collapsed = new Set(sections.filter(section => section.defaultCollapsed).map(section => section.from))
        return { sections, collapsed, decorations: buildDecorations(state, sections, collapsed) }
      },
      apply: (transaction, previous, _oldState, state) => {
        const action = transaction.getMeta(videoPromptHeadingHighlightPluginKey) as FoldAction | undefined
        if (!transaction.docChanged && !action) return previous
        const sections = transaction.docChanged || action?.refresh ? collectVideoPromptSections(state.doc) : previous.sections
        const positions = new Set(sections.map(section => section.from))
        const mappedSections = new Map<number, VideoPromptSection>()
        for (const section of previous.sections) {
          const mapped = transaction.mapping.mapResult(section.from, 1)
          if (!mapped.deleted) mappedSections.set(mapped.pos, section)
        }
        const sameSection = (before: VideoPromptSection | undefined, after: VideoPromptSection | undefined) =>
          before && after && before.ruleId === after.ruleId && before.level === after.level
        const collapsed = new Set<number>()
        for (const position of previous.collapsed) {
          const mapped = transaction.mapping.mapResult(position, 1)
          const before = previous.sections.find(section => section.from === position)
          const after = sections.find(section => section.from === mapped.pos)
          if (!mapped.deleted && sameSection(before, after) && before?.defaultCollapsed === after?.defaultCollapsed) collapsed.add(mapped.pos)
        }
        // A saved default applies to new/reloaded headings and changes of that preference.
        // Unrelated edits, colors and language refreshes preserve each heading's temporary fold state.
        for (const section of sections) {
          const before = mappedSections.get(section.from)
          if (section.defaultCollapsed && (!sameSection(before, section) || before?.defaultCollapsed !== section.defaultCollapsed)) collapsed.add(section.from)
        }
        if (action?.toggle !== undefined && positions.has(action.toggle)) {
          if (collapsed.has(action.toggle)) collapsed.delete(action.toggle)
          else collapsed.add(action.toggle)
        }
        action?.reveal?.forEach(position => collapsed.delete(position))
        return { sections, collapsed, decorations: buildDecorations(state, sections, collapsed) }
      },
    },
    props: {
      attributes: (state): Record<string, string> => videoPromptHeadingHighlightPluginKey.getState(state)?.sections.length ? { 'data-video-prompt-document': 'true' } : {},
      decorations: state => videoPromptHeadingHighlightPluginKey.getState(state)?.decorations ?? DecorationSet.empty,
      handleKeyDown(view, event) {
        if (!['Backspace', 'Delete'].includes(event.key) || !view.state.selection.empty) return false
        const { $from } = view.state.selection
        if (!$from.depth) return false
        const data = videoPromptHeadingHighlightPluginKey.getState(view.state)
        const boundary = data?.sections.find(section => data.collapsed.has(section.from) && (
          (event.key === 'Backspace' && $from.parentOffset === 0 && $from.before() === section.end)
          || (event.key === 'Delete' && $from.before() === section.from && $from.pos >= section.from + 1 + section.labelTo)
        ))
        if (!boundary) return false
        view.dispatch(view.state.tr.setMeta(videoPromptHeadingHighlightPluginKey, { reveal: [boundary.from] } satisfies FoldAction))
        return true
      },
    },
    appendTransaction(transactions, _oldState, state) {
      const data = videoPromptHeadingHighlightPluginKey.getState(state)
      // Loading content or changing defaults can hide the old caret. Keep it on the outermost
      // folded heading instead of reopening the saved default or leaving an invisible cursor.
      if (state.selection.empty && transactions.some(transaction => transaction.docChanged
        || (transaction.getMeta(videoPromptHeadingHighlightPluginKey) as FoldAction | undefined)?.refresh)) {
        const hidden = data?.sections.find(section => data.collapsed.has(section.from)
          && state.selection.to > hiddenStart(section) && state.selection.from < section.end)
        if (hidden) return state.tr.setSelection(TextSelection.near(state.doc.resolve(hidden.from + 1 + hidden.labelTo)))
          .setMeta(videoPromptHeadingHighlightPluginKey, {} satisfies FoldAction)
      }
      if (!transactions.some(transaction => transaction.selectionSet) || transactions.some(transaction => transaction.getMeta(videoPromptHeadingHighlightPluginKey))) return null
      const reveal = data?.sections.filter(section => data.collapsed.has(section.from)
        && state.selection.to > hiddenStart(section) && state.selection.from < section.end).map(section => section.from) ?? []
      return reveal.length ? state.tr.setMeta(videoPromptHeadingHighlightPluginKey, { reveal } satisfies FoldAction) : null
    },
    view(view) {
      const refresh = () => view.dispatch(view.state.tr.setMeta(videoPromptHeadingHighlightPluginKey, { refresh: true } satisfies FoldAction))
      i18n.on('languageChanged', refresh)
      const unsubscribe = subscribeVideoPromptSectionRules(refresh)
      return { destroy: () => { i18n.off('languageChanged', refresh); unsubscribe() } }
    },
  })
}

/** All presentation and folds are decorations; prompt JSON, plain text and asset mentions stay intact. */
export const VideoPromptHeadingHighlight = Extension.create({
  name: 'videoPromptHeadingHighlight',
  addProseMirrorPlugins: () => [createVideoPromptHeadingHighlightPlugin()],
})
