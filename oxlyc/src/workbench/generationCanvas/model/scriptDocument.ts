import { SCRIPT_FILE_EXTENSIONS } from '../../../../electron/shared/scriptFiles'
import type { GenerationCanvasNode } from './generationCanvasTypes'

export const SCRIPT_ICON_SIZE = { width: 144, height: 160 }
const formats = new Set(SCRIPT_FILE_EXTENSIONS)
const byType = new Map([
  ['text/plain', 'txt'], ['text/markdown', 'md'], ['text/html', 'html'], ['text/csv', 'csv'],
  ['text/vtt', 'vtt'], ['application/pdf', 'pdf'], ['application/msword', 'doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
])

export function scriptFormat(file: { name: string; type?: string }): string {
  const ext = /\.([^./\\]+)$/u.exec(file.name.trim())?.[1]?.toLowerCase()
  const format = ext ?? byType.get(file.type?.split(';')[0].trim().toLowerCase() ?? '')
  return format && formats.has(format) ? format : ''
}

export function isScriptCanvasFile(file: { name: string; type?: string }): boolean {
  return !!scriptFormat(file)
}

/** Some drag sources expose only a MIME type. Give the project copy the same
 * extension that the reader and future attachment requests will use. */
export function namedScriptFile(file: File): File {
  if (file.name.includes('.')) return file
  const format = scriptFormat(file)
  return format ? new File([file], (file.name || 'Script') + '.' + format, { type: file.type, lastModified: file.lastModified }) : file
}

type DocumentNode = Pick<GenerationCanvasNode, 'kind' | 'meta'>
export function isScriptDocumentNode(node: DocumentNode | undefined): boolean {
  return node?.kind === 'text' && node.meta?.source === 'script-file'
}

/** Derive a display label from a cover only. Never use a line of dialogue as the filename. */
export function scriptDocumentTitle(fileName: string, text: string): string {
  const clean = (value: string) => value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim()
  const file = clean(fileName.replace(/^.*[/\\]/u, ''))
  const fallback = file.replace(/\.[^.]+$/u, '').trim() || file
  const lines = text.slice(0, 1400).split(/[\r\n]+/u).map(line => line.trim()).filter(Boolean).slice(0, 8)
  for (const [i, line] of lines.entries()) {
    if (/^(?:第.{1,8}[场集幕]|\d+[-－—]\d+|(?:INT|EXT|SCENE)\b|\d{1,2}:\d\d:)/iu.test(line)) break
    const heading = /^#\s+(.+)$/u.exec(line)?.[1]
    const title = /^(?:剧名|片名|剧本名|书名|标题|title)\s*[:：]\s*(.+)$/iu.exec(heading || line)?.[1]
    const book = /^《([^《》]+)》(?:\s*(?:剧本|第.{1,10}集))?$/u.exec(title || heading || line)?.[1]
    const standalone = !i && /^(?:编剧|作者|剧本|第.{1,8}[集场幕]|\d+[-－—]\d+|written by)/iu.test(lines[1] || '') &&
      /^[\p{L}\p{N}· '’-]{2,32}$/u.test(line) ? line : ''
    const name = clean(book || title || heading || standalone)
    if (name && name.length <= 80 &&
      !/^(?:编剧|作者|导演|出品|written by\b|author\b|第.{1,8}[场集幕]|\d+[-－—]\d+)/iu.test(name) &&
      !/^(?:(?:电影|电视剧|短剧)?剧本(?:模板)?|正文|untitled|screenplay|script)$/iu.test(name))
      return name
  }
  return fallback
}
