import type { JSONContent } from '@tiptap/react'
import { parsePromptSegments, type PromptMentionReference } from './promptMentions'

export function promptToContent(
  prompt: string,
  references: readonly PromptMentionReference[] | readonly string[] = [],
): JSONContent {
  const normalized = references.map((reference, index) => typeof reference === 'string'
    ? { url: reference, kind: 'image' as const, index: index + 1 }
    : reference)
  const segments = parsePromptSegments(prompt)
  const paragraphs: JSONContent[] = [{ type: 'paragraph', content: [] }]
  const pushInline = (node: JSONContent) => { (paragraphs[paragraphs.length - 1].content as JSONContent[]).push(node) }
  for (const seg of segments) {
    if (seg.type === 'mention') {
      const reference = normalized.find((candidate) => candidate.url === seg.url)
      pushInline({
        type: 'assetMention',
        // label = 档案措辞（6home：图1 / 音频1）。缺省 null → chip 回落通用措辞（图片1 / Image 1）。
        attrs: { url: seg.url, index: reference?.index ?? null, kind: reference?.kind ?? 'image', label: reference?.label ?? null },
      })
      continue
    }
    seg.value.split('\n').forEach((line, index) => {
      if (index > 0) paragraphs.push({ type: 'paragraph', content: [] })
      if (line) pushInline({ type: 'text', text: line })
    })
  }
  return {
    type: 'doc',
    content: paragraphs.map((p) => {
      const inline = p.content as JSONContent[]
      return inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' }
    }),
  }
}
