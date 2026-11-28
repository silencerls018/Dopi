import type { JSONContent } from '@tiptap/react'

function textContent(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  return (node.content ?? []).map(textContent).join('')
}

/** Keep the archived prompt as literal plain text while Tiptap supplies rich display decorations. */
export function archivedPromptTextToContent(value: string): JSONContent {
  const lines = value.replace(/\r\n/g, '\n').split('\n')
  return {
    type: 'doc',
    content: lines.map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : undefined,
    })),
  }
}

export function archivedPromptContentToText(content: JSONContent): string {
  return (content.content ?? []).map(textContent).join('\n')
}
