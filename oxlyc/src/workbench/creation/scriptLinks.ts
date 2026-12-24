import { create } from 'zustand'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { sceneOptions, type SceneBreak } from './scriptStructure'
import { parseScriptScenes, type ScriptScene } from './scriptOutline'
import { deliveryFingerprint } from './directorDeliveryRevision'

export type Passage = { text: string; sceneCode: string; start: number; fingerprint: string; unique?: boolean }
export type ScriptLink = Passage & { canvasId: string; nodeId: string }
export const useScriptReturn = create<{ request: { projectId: string; link: ScriptLink } | null }>(() => ({ request: null }))

export function validLink(entry: unknown): entry is ScriptLink {
  if (!entry || typeof entry !== 'object') return false
  const link = entry as ScriptLink
  return Boolean(link.nodeId && link.canvasId && link.text && link.fingerprint &&
    [link.nodeId, link.canvasId, link.text, link.fingerprint, link.sceneCode].every(s => typeof s === 'string') &&
    (link.unique === undefined || typeof link.unique === 'boolean') && Number.isSafeInteger(link.start) && link.start >= 0)
}

// Plain-text offsets survive formatting changes. Only build the text/position index on an explicit user action.
export function indexScript(doc: ProseMirrorNode) {
  const spans: Array<{ start: number; pos: number; length: number }> = []
  let text = ''
  let first = true
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (!first) text += '\n'
      first = false
    }
    const value = node.isText ? node.text : node.type.name === 'hardBreak' ? '\n' : ''
    if (value) {
      spans.push({ start: text.length, pos, length: value.length })
      text += value
    }
  })
  return { text, spans }
}

function sceneRange(text: string, code: string, scenes: ScriptScene[]) {
  if (!code) return { start: 0, end: text.length }
  const matches = scenes.filter(scene => scene.code === code)
  if (matches.length !== 1) return null
  const lines = text.split('\n')
  const { startLine, endLine } = matches[0]
  const start = startLine ? lines.slice(0, startLine).join('\n').length + 1 : 0
  return { start, end: lines.slice(0, endLine + 1).join('\n').length }
}

export function readPassage(doc: ProseMirrorNode, from: number, to: number, sceneCode?: string, breaks?: SceneBreak[]): Passage | null {
  const { text, spans } = indexScript(doc)
  const offset = (position: number) => {
    const item = spans.find(s => s.pos + s.length >= position)
    return item ? item.start + Math.max(0, position - item.pos) : text.length
  }
  const raw = text.slice(offset(from), offset(to))
  const quote = raw.trim()
  if (!quote) return null
  const start = offset(from) + raw.length - raw.trimStart().length
  const line = text.slice(0, start).split('\n').length - 1
  const leading = text.slice(0, text.length - text.trimStart().length).split('\n').length - 1
  const scenes = sceneCode ? [] : parseScriptScenes(text.trim(), sceneOptions(text.trim(), breaks)).map(item => ({
    ...item, startLine: item.startLine + leading, endLine: item.endLine + leading,
  }))
  const scene = scenes.find(s => s.startLine <= line && s.endLine >= line)
  const code = sceneCode || scene?.code || ''
  const range = sceneCode ? { start: 0, end: text.length } : sceneRange(text, code, scenes)
  const scoped = range && start >= range.start && start + quote.length <= range.end
  const base = scoped ? range.start : 0
  const original = scoped ? text.slice(base, range.end) : text
  return { text: quote, sceneCode: scoped ? code : '', start: start - base,
    unique: original.indexOf(quote) === original.lastIndexOf(quote), fingerprint: deliveryFingerprint(original) }
}

export function findPassage(doc: ProseMirrorNode, origin: Passage, visibleScene?: string) {
  const { text, spans } = indexScript(doc)
  const range = visibleScene && visibleScene === origin.sceneCode
    ? { start: 0, end: text.length }
    : sceneRange(text, origin.sceneCode, origin.sceneCode ? parseScriptScenes(text) : [])
  if (!range) return null
  const scoped = text.slice(range.start, range.end)
  const same = deliveryFingerprint(scoped) === origin.fingerprint
  if (!same && !origin.unique) return null
  const at = same ? origin.start : scoped.indexOf(origin.text)
  if (at < 0 || !scoped.startsWith(origin.text, at) || (!same && scoped.indexOf(origin.text, at + 1) !== -1)) return null
  const point = (offset: number) => {
    const span = spans.find(s => s.start <= offset && offset < s.start + s.length)
    return span ? span.pos + offset - span.start : null
  }
  const from = point(range.start + at)
  const last = point(range.start + at + origin.text.length - 1)
  return from !== null && last !== null ? { from, to: last + 1 } : null
}

export function samePassage(a: Passage, b: Passage) {
  return a.sceneCode === b.sceneCode && a.text === b.text && ((a.unique && b.unique) || (a.start === b.start && a.fingerprint === b.fingerprint))
}
