import type { Editor } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseNode } from '@tiptap/pm/model'
import { StepMap } from '@tiptap/pm/transform'
import { closeHistory } from '@tiptap/pm/history'
import { type EditorState, type Transaction } from '@tiptap/pm/state'
import { screenplayHeading } from '../../../../electron/shared/drama/screenplayScenes'

// A transaction must belong to the exact editor and immutable document captured on submit.
// An old editor can unmount after the next one has registered.
let current: Editor | null = null
let session = Symbol()
export function registerWriterEditor(editor: Editor | null): () => void {
  const id = Symbol()
  session = id
  current = editor
  return () => { if (session === id) current = null }
}

/** The shared plain text selection omits Shift+Enter. Preserve it in both preview and request. */
export function selectedPassage(text: string): string {
  if (!text.trim() || !current || current.isDestroyed) return text
  const { doc, selection: { from, to } } = current.state
  return doc.textBetween(from, to, '\n').trim() === text
    ? doc.textBetween(from, to, '\n', '\n').trim()
    : text
}

export interface WriterRange {
  session?: symbol
  doc: ProseNode
  from: number
  to: number
  selection: boolean
}

export function captureWriterRange(state: EditorState, selection: boolean, original: string): WriterRange | null {
  const { doc } = state
  const { from, to } = selection ? state.selection : { from: 0, to: doc.content.size }
  if (!original.trim() || doc.textBetween(from, to, '\n', '\n').trim() !== original.trim()) return null
  return { doc, from, to, selection }
}

export function captureWriterTarget(selection: boolean, original: string): WriterRange | null {
  const range = current && !current.isDestroyed ? captureWriterRange(current.state, selection, original) : null
  return range && { ...range, session }
}

interface Line {
  text: string
  from: number
  to: number
  mixed: boolean
  heading: boolean
}

function getLines({ doc, from, to }: WriterRange): Line[] {
  const lines: Line[] = []
  let heading = false
  const nextLine = () => lines.push({ text: '', from: 0, to: 0, mixed: false, heading })
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      heading = node.type.name !== 'paragraph'
      nextLine()
    } else if (node.type.name === 'hardBreak') nextLine()
    else if (node.isText && node.text) {
      const line = lines.at(-1)
      if (!line) return
      const start = Math.max(from, pos)
      const end = Math.min(to, pos + node.nodeSize)
      if (line.text) line.mixed = true
      else line.from = start
      line.to = end
      line.text += node.text.slice(start - pos, end - pos)
    }
  })
  const start = lines.findIndex(l => l.text.trim())
  while (lines.length && !lines.at(-1)?.text.trim()) lines.pop()
  return lines.slice(Math.max(0, start))
}

/** A partial selection can include just the final digit of a slate. Check the entire physical line. */
function touchesHeading(target: WriterRange, line: Line, replacement: string) {
  let prefix = '', suffix = ''
  if (target.selection && line.from === target.from) {
    const { parent, parentOffset } = target.doc.resolve(line.from)
    prefix = parent.textBetween(0, parentOffset, '\n', '\n').split('\n').at(-1) || ''
  }
  if (target.selection && line.to === target.to) {
    const { parent, parentOffset } = target.doc.resolve(line.to)
    suffix = parent.textBetween(parentOffset, parent.content.size, '\n', '\n').split('\n')[0]
  }
  return screenplayHeading(prefix + line.text + suffix) || screenplayHeading(prefix + replacement + suffix)
}

// A separate replace step per line retains a complete intermediate document per change.
// Rebuild only the affected slice and keep existing marks, blocks and hard breaks intact.
function replaceLines(state: EditorState, changes: Map<number, string>, from: number, to: number) {
  const slice = state.doc.slice(from, to)
  const positions: number[] = []
  function patch(fragment: Fragment, start: number): Fragment {
    const nodes: ProseNode[] = []
    fragment.forEach((node, offset) => {
      const pos = start + offset
      const next = node.isText && changes.get(pos)
      if (next) {
        positions.push(pos, node.nodeSize, next.length)
        nodes.push(state.schema.text(next, node.marks))
      } else nodes.push(node.isLeaf ? node : node.copy(patch(node.content, pos + 1)))
    })
    return Fragment.fromArray(nodes)
  }
  const content = patch(slice.content, from - slice.openStart)
  if (positions.length !== changes.size * 3) return null
  const tr = closeHistory(state.tr).replace(from, to, new Slice(content, slice.openStart, slice.openEnd))
  tr.setSelection(state.selection.map(tr.doc, new StepMap(positions)))
  return tr.docChanged ? tr : null
}

/** Only change text runs. Leave the original structure, speaker headings, marks and whitespace in place. */
export function writerTransaction(state: EditorState, target: WriterRange, candidate: string, append: boolean): Transaction | null {
  if (state.doc !== target.doc || !candidate.trim()) return null
  const { doc, schema } = state
  const rows = candidate.replace(/\r\n?/g, '\n').trim().split('\n')
  if (append) {
    if (rows.some(row => screenplayHeading(row))) return null
    const end = doc.resolve(target.to)
    if (target.selection && (end.depth !== 1 || end.parentOffset !== end.parent.content.size)) return null
    const at = target.selection ? end.after(1) : doc.content.size
    const blocks = rows.map(text => schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined))
    return closeHistory(state.tr).insert(at, blocks)
  }
  const lines = getLines(target)
  if (rows.length !== lines.length) return null
  const changes = new Map<number, string>()
  let from = doc.content.size, to = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const next = rows[i].trim()
    if (next === line.text.trim()) continue
    if (line.mixed || line.heading || !line.text.trim() || !next) return null
    const value = line.text.slice(0, line.text.length - line.text.trimStart().length) + next + line.text.slice(line.text.trimEnd().length)
    if (touchesHeading(target, line, value)) return null
    from = Math.min(from, line.from)
    to = line.to
    changes.set(line.from, value)
  }
  return changes.size ? replaceLines(state, changes, from, to) : null
}

export function canApplyWriterEdit(target: WriterRange | null, text: string, append: boolean): boolean {
  return !!target && target.session === session && !!current && !current.isDestroyed && !!writerTransaction(current.state, target, text, append)
}

export function applyWriterEdit(target: WriterRange | null, text: string, append: boolean): (() => boolean) | null {
  const editor = current
  if (!target || target.session !== session || !editor || editor.isDestroyed || editor.view.composing || !editor.isEditable) return null
  const tr = writerTransaction(editor.state, target, text, append)
  if (!tr) return null
  editor.view.dispatch(tr)
  if (!editor.state.doc.eq(tr.doc)) return null
  const applied = editor.state.doc
  // Keep an immediately following keystroke out of the writer's undo group.
  editor.view.dispatch(closeHistory(editor.state.tr))
  return () => {
    if (target.session !== session || editor !== current || editor.isDestroyed || editor.view.composing || editor.state.doc !== applied) return false
    return editor.commands.undo()
  }
}
