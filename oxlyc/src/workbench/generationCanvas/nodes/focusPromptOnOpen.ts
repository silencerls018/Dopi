import { Selection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/react'
import { videoPromptHeadingHighlightPluginKey } from '../../common/videoPromptHeadingHighlight'

/** Keep the initial selection and focus in the same frame. A delayed second
 * focus can otherwise replace a fresh Select All, or steal focus from a menu. */
export function focusPromptOnOpen(editor: Editor): void {
  const doc = editor.view.dom.ownerDocument
  const previous = doc.activeElement
  window.requestAnimationFrame(() => {
    if (editor.isDestroyed || editor.view.hasFocus()) return
    if (doc.activeElement !== previous && doc.activeElement !== doc.body) return
    if (editor.view.dom.closest('[data-expanded-node-prompt]')?.contains(doc.activeElement)) return
    const { view } = editor
    view.focus()
    const { state } = view
    const folding = videoPromptHeadingHighlightPluginKey.getState(state)
    // Moving the caret into a folded closing section would expand it on open.
    const foldedEnd = folding?.sections.some(section =>
      section.end === state.doc.content.size && folding.collapsed.has(section.from))
    const caret = foldedEnd ? Selection.atStart(state.doc) : Selection.atEnd(state.doc)
    view.dispatch(state.tr.setSelection(caret).scrollIntoView())
  })
}
