import { extractScriptNodeText } from '../shared/scriptNodeText'
import { markdownToTiptapContent } from './markdownToTiptap'

/** The editor owns the body. On text nodes prompt may instead be a writing instruction. */
export function canvasNodeText(node: { kind: string; prompt?: string; contentJson?: unknown }): string {
  const prompt = typeof node.prompt === 'string' ? node.prompt : ''
  if (node.kind !== 'text' || node.contentJson == null) return prompt

  const body = extractScriptNodeText(node.contentJson)
  if (!body.trim()) return ''
  if (!prompt || body === prompt) return body

  // Created/imported nodes can also hold the original Markdown. Keep its exact
  // line numbers and formatting only while it still renders as this document.
  const original = { type: 'doc', content: markdownToTiptapContent(prompt) }
  return extractScriptNodeText(original) === body ? prompt : body
}
