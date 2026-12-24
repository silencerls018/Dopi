import { extractScriptNodeText } from '../../../electron/shared/scriptNodeText'
import type { WorkbenchDocument } from '../workbenchTypes'
import { parseScriptScenes, type ScriptScene } from './scriptOutline'
import { moveSceneLinks } from './sceneLinkPositions'
import { deliveryFingerprint } from './directorDeliveryRevision'

/** Relative to the trimmed manuscript, never the order of scenes shown in the outline. */
export type SceneBreak = { line: number; action: 'split' | 'merge'; fingerprint: string }

export function normalizeSceneBreaks(values: unknown[]): SceneBreak[] {
  const result = new Map<number, SceneBreak>()
  for (const item of values) {
    if (!item || typeof item !== 'object') continue
    const { action, line, fingerprint } = item as SceneBreak
    if ((action === 'split' || action === 'merge') && Number.isSafeInteger(line) && line >= 0 &&
      typeof fingerprint === 'string' && fingerprint.length < 64) result.set(line, { action, line, fingerprint })
  }
  return [...result.values()].sort((a, b) => a.line - b.line)
}

const identity = (line: string) => deliveryFingerprint(line.trim())

export function sceneOptions(text: string, breaks?: readonly SceneBreak[]) {
  if (!breaks?.length) return undefined
  const lines = text.split('\n')
  const splitBefore: number[] = []
  const mergeBefore: number[] = []
  for (const mark of breaks) {
    if (mark.line >= lines.length || identity(lines[mark.line]) !== mark.fingerprint) continue
    if (mark.action === 'split') splitBefore.push(mark.line)
    else mergeBefore.push(mark.line)
  }
  return { splitBefore, mergeBefore }
}

export function parseDocumentScenes(doc: WorkbenchDocument, text = extractScriptNodeText(doc.contentJson).trim()): ScriptScene[] {
  return parseScriptScenes(text, sceneOptions(text, doc.sceneBreaks))
}

export function setSceneBoundary(doc: WorkbenchDocument, line: number, action: SceneBreak['action']) {
  const text = extractScriptNodeText(doc.contentJson).trim()
  const target = text.split('\n')[line]
  if (!target?.trim()) return doc
  const sceneBreaks = (doc.sceneBreaks || []).filter(entry => entry.line !== line)
  const automatic = parseScriptScenes(text, sceneOptions(text, sceneBreaks)).some(scene => scene.startLine === line)
  if (automatic !== (action === 'split')) sceneBreaks.push({ action, line, fingerprint: identity(target) })
  return updateSceneLinks(doc, { ...doc, sceneBreaks, updatedAt: Date.now() })
}

function updateSceneLinks(doc: WorkbenchDocument, next: WorkbenchDocument): WorkbenchDocument {
  if (!doc.canvasLinks?.length) return next
  const before = extractScriptNodeText(doc.contentJson)
  const after = extractScriptNodeText(next.contentJson)
  const old = parseDocumentScenes(doc, before.trim())
  const scenes = parseDocumentScenes(next, after.trim())
  if (old.length === scenes.length && old.every((s, i) =>
    s.code === scenes[i].code && s.startLine === scenes[i].startLine && s.endLine === scenes[i].endLine)) return next
  return { ...next, canvasLinks: moveSceneLinks(doc.canvasLinks, before, old, after, scenes) }
}

/** Adopt only new boundaries. Existing cuts, merges, paragraph content and typography are immutable here. */
export function addReviewedSceneBreaks(doc: WorkbenchDocument, choices: readonly number[]) {
  if (!choices.length) return doc
  const text = extractScriptNodeText(doc.contentJson).trim()
  const lines = text.split('\n')
  const existing = parseDocumentScenes(doc, text)
  const protectedLines = new Set([...existing.map(s => s.startLine), ...(doc.sceneBreaks || []).map(m => m.line)])
  const additions: SceneBreak[] = []
  for (const line of new Set(choices)) {
    if (!Number.isSafeInteger(line) || line <= 0 || protectedLines.has(line) || !lines[line]?.trim()) continue
    additions.push({ line, action: 'split', fingerprint: identity(lines[line]) })
  }
  if (!additions.length) return doc
  const next = { ...doc, sceneBreaks: [...(doc.sceneBreaks || []), ...additions], updatedAt: Date.now() }
  const starts = new Set(parseDocumentScenes(next, text).map(s => s.startLine))
  if (additions.some(m => !starts.has(m.line)) || existing.some(s => !starts.has(s.startLine))) return doc
  return updateSceneLinks(doc, next)
}

/** Follow a local edit or an insertion above a manual boundary. Never attach a removed line to its successor. */
export function withEditedScript(doc: WorkbenchDocument, contentJson: unknown): WorkbenchDocument {
  const next = { ...doc, contentJson, updatedAt: Date.now() }
  if (!doc.sceneBreaks?.length) return updateSceneLinks(doc, next)
  const before = extractScriptNodeText(doc.contentJson).trim().split('\n')
  const after = extractScriptNodeText(contentJson).trim().split('\n')
  let from = 0
  while (from < before.length && before[from] === after[from]) from++
  let end = before.length
  const shift = after.length - before.length
  while (end > from && end + shift > from && before[end - 1] === after[end + shift - 1]) end--
  next.sceneBreaks = doc.sceneBreaks.flatMap(mark => {
    if (mark.line < from || (!shift && before[mark.line] === after[mark.line])) return [mark]
    if (mark.line >= end) return [{ ...mark, line: mark.line + shift }]
    if (end - from === 1 && shift === 0 && after[from]?.trim())
      return [{ ...mark, fingerprint: identity(after[from]) }]
    return []
  })
  return updateSceneLinks(doc, next)
}
