import type { JSONContent } from '@tiptap/core'
import { normalizeWorkbenchContentJson } from '../workbenchTypes'
import { parseScriptScenes, type ScriptScene } from './scriptOutline'
import { sceneOptions, type SceneBreak } from './scriptStructure'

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

function documentScene(content: unknown, scene: ScriptScene, breaks?: SceneBreak[]) {
  const doc = normalizeWorkbenchContentJson(content) as JSONContent
  // Scene bounds already include manual splits. Translate the trimmed manuscript back to document lines.
  const text = extractScriptNodeText(doc)
  const leading = text.slice(0, text.length - text.trimStart().length).split('\n').length - 1
  const source = text.trim()
  const matched = parseScriptScenes(source, sceneOptions(source, breaks)).find(item => item.id === scene.id)
  if (!matched || matched.code !== scene.code || matched.startLine !== scene.startLine) return { doc, current: null }
  const current = { startLine: leading + matched.startLine, endLine: leading + matched.endLine }
  return { doc, current }
}

export function readScriptSceneContent(content: unknown, scene: ScriptScene, breaks?: SceneBreak[]): JSONContent {
  const { doc, current } = documentScene(content, scene, breaks)
  return current ? sliceLines(doc, current.startLine, current.endLine)! : { type: 'doc', content: [] }
}

export function replaceScriptSceneContent(content: unknown, scene: ScriptScene, replacement: unknown, breaks?: SceneBreak[]): JSONContent {
  const { doc, current } = documentScene(content, scene, breaks)
  if (!current) return doc
  const next = normalizeWorkbenchContentJson(replacement) as JSONContent
  const selected = sliceLines(doc, current.startLine, current.endLine)
  if (JSON.stringify(selected) === JSON.stringify(next)) return doc
  const before = sliceLines(doc, 0, current.startLine - 1)?.content || []
  const after = sliceLines(doc, current.endLine + 1, Infinity)?.content || []
  return { ...doc, content: [...before, ...(next.content || []), ...after] }
}
