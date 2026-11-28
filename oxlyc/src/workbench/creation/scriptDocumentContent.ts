import type { JSONContent } from '@tiptap/core'
import { normalizeWorkbenchContentJson } from '../workbenchTypes'
import { parseScriptScenes, type ScriptScene } from './scriptOutline'

import { extractScriptNodeText, inlineScriptBlocks as INLINE_CONTENT } from '../../../electron/shared/scriptNodeText'
export { extractScriptNodeText }

/** Keep rich-text nodes/marks when cutting a scene, including scenes pasted with Shift+Enter. */
function sliceLines(node: JSONContent, from: number, to: number): JSONContent | null {
  const text = extractScriptNodeText(node)
  const lastLine = text.split('\n').length - 1
  if (to < 0 || from > lastLine || from > to) return null
  if (from <= 0 && to >= lastLine) return node
  if (node.type === 'text') {
    const selected = text.split('\n').slice(Math.max(0, from), to + 1).join('\n')
    return selected ? { ...node, text: selected } : null
  }
  if (node.type === 'hardBreak') return from <= 0 && to >= 1 ? node : null
  const inline = INLINE_CONTENT.has(node.type || '')
  let line = 0
  const content = (node.content || []).flatMap((child) => {
    const childLines = extractScriptNodeText(child).split('\n').length
    const selected = sliceLines(child, from - line, to - line)
    line += childLines - (inline ? 1 : 0)
    return selected ? [selected] : []
  })
  return { ...node, content }
}

function documentScene(content: unknown, scene: ScriptScene) {
  const doc = normalizeWorkbenchContentJson(content) as JSONContent
  // Use untrimmed text here: leading blank paragraphs must not shift scene offsets.
  const current = parseScriptScenes(extractScriptNodeText(doc)).find((candidate) => candidate.id === scene.id)
  return { doc, current }
}

export function readScriptSceneContent(content: unknown, scene: ScriptScene): JSONContent {
  const { doc, current } = documentScene(content, scene)
  return current ? sliceLines(doc, current.startLine, current.endLine)! : { type: 'doc', content: [] }
}

export function replaceScriptSceneContent(content: unknown, scene: ScriptScene, replacement: unknown): JSONContent {
  const { doc, current } = documentScene(content, scene)
  if (!current) return doc
  const next = normalizeWorkbenchContentJson(replacement) as JSONContent
  const selected = sliceLines(doc, current.startLine, current.endLine)
  if (JSON.stringify(selected) === JSON.stringify(next)) return doc
  const before = sliceLines(doc, 0, current.startLine - 1)?.content || []
  const after = sliceLines(doc, current.endLine + 1, Infinity)?.content || []
  return { ...doc, content: [...before, ...(next.content || []), ...after] }
}
