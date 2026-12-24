import type { JSONContent } from '@tiptap/core'
import { parseSwsPromptLayout } from '../../../electron/kanban/swsPromptLayout'
import { CREW_COMPACT_PARTS } from '../../../electron/shared/crewPromptPresentation'

/** Prompt exports use fenced blocks. Present their lines as editable sections,
 * retaining every character; ordinary code blocks keep their original schema. */
export function videoPromptDocumentContent(content: JSONContent): JSONContent {
  if (!content.content) return content
  let changed = false
  const children = content.content.flatMap(node => {
    if (node.type === 'codeBlock') {
      const text = (node.content ?? []).map(child => child.text ?? '').join('')
      if (text.split(/\r?\n/u, 1)[0] === CREW_COMPACT_PARTS[0] && parseSwsPromptLayout(text)) {
        changed = true
        return text.split('\n').map(line => ({ type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}) }))
      }
    }
    const next = videoPromptDocumentContent(node)
    if (next !== node) changed = true
    return [next]
  })
  return changed ? { ...content, content: children } : content
}
