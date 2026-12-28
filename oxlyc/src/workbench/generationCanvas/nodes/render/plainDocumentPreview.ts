import type { JSONContent } from '@tiptap/core'
import type { VideoPromptSectionRule } from '../../../common/videoPromptSectionPreference'
import { readVideoPromptHeading } from '../../../common/videoPromptSections'
import type { TiptapDocJson } from '../../model/generationCanvasTypes'

/** Render only the lossless subset of a document as static React paragraphs.
 * Any rich structure, inline mark or foldable prompt stays with the editor. */
export function plainDocumentPreview(doc: TiptapDocJson | undefined, rules: VideoPromptSectionRule[]): string[] | null {
  if (!doc?.content?.length) return ['']
  const paragraphs: string[] = []
  for (const block of doc.content as JSONContent[]) {
    if (block?.type !== 'paragraph' || block.attrs || block.marks?.length) return null
    let line = ''
    for (const run of block.content ?? []) {
      if (run?.type !== 'text' || run.marks?.length || typeof run.text !== 'string' || run.attrs) return null
      line += run.text
    }
    if (line && readVideoPromptHeading(line, rules)) return null
    paragraphs.push(line)
  }
  return paragraphs
}
