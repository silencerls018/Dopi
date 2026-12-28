import path from 'node:path'
import { DOMParser, type Element, type Node } from '@xmldom/xmldom'
import { unzipSync } from 'fflate'

export function decodeScriptBytes(input: Uint8Array) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(bytes) }
}

export function readPlainScriptText(bytes: Uint8Array) {
  const text = decodeScriptBytes(bytes)
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i)
    if (char < 9 || (char > 13 && char < 32)) throw new Error('文件包含二进制数据，请检查文件格式。')
  }
  return text
}

function element(text: string, html = false): Element {
  if (/<!ENTITY\b/i.test(text)) throw new Error('文档包含自定义 XML 实体，请导出为标准剧本文档。')
  const doc = new DOMParser({ onError(level) {
    if (!html && level !== 'warning') throw new Error('XML 结构不完整')
  } }).parseFromString(text, html ? 'text/html' : 'application/xml')
  if (!doc.documentElement) throw new Error('文档没有正文')
  return doc.documentElement
}

const blockTags = new Set(['p', 'h', 'paragraph', 'div', 'section', 'article', 'li', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const ignored = new Set(['head', 'script', 'style', 'noscript', 'template', 'annotation', 'notes', 'scriptnote', 'headerandfooter', 'tracked-changes'])
const htmlBlocks = new Set(['pre', 'textarea', 'blockquote', 'figure', 'figcaption', 'main', 'dt', 'dd', 'summary', 'details'])
const htmlIgnored = new Set(['title', 'iframe', 'object', 'embed', 'canvas', 'svg'])

/** Only collect visible body text. Style runs join inline, paragraphs retain their boundaries. */
function bodyText(root: Element, html = false) {
  const output: string[] = []
  const walk = (node: Node, depth: number) => {
    if (depth > 256) throw new Error('文档嵌套层级过深')
    if (node.nodeType === 3 || node.nodeType === 4) {
      const value = node.nodeValue || ''
      if (value.trim() || !/[\r\n]/.test(value)) output.push(value)
      return
    }
    if (node.nodeType !== 1) return
    const item = node as Element
    const tag = (item.localName || node.nodeName).toLowerCase()
    if (ignored.has(tag)) return
    if (html && (htmlIgnored.has(tag) || item.hasAttribute('hidden') ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(item.getAttribute('style') || ''))) return
    if (tag === 'br' || tag === 'line-break') { output.push('\n'); return }
    if (tag === 'tab') { output.push('\t'); return }
    if (tag === 's' && (node as Element).prefix === 'text') {
      const count = Number((node as Element).getAttribute('text:c') || 1)
      output.push(' '.repeat(Math.min(1024, Math.max(1, count || 1))))
      return
    }
    const block = blockTags.has(tag) || (html && htmlBlocks.has(tag))
    if (block) output.push('\n')
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child, depth + 1)
    if (block) output.push('\n')
    else if (tag === 'td' || tag === 'th') output.push('\t')
  }
  walk(root, 0)
  return output.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim()
}

export function readScriptMarkup(text: string, format: 'fdx' | 'odf' | 'html') {
  if (format === 'html') {
    if (text.includes('\0')) throw new Error('网页文件包含无效字符，请另存为 UTF-8 文本。')
    // xmldom is an offline parser. Give saved fragments with sibling blocks a
    // single root too, without ever navigating to the page or fetching resources.
    const source = /<html(?:\s|>)/i.test(text) ? text :
      '<html>' + text.replace(/^\s*<!doctype\s+html[^>]*>/i, '') + '</html>'
    return bodyText(element(source, true), true)
  }
  const root = element(text)
  if (format === 'fdx') {
    const content = Array.from(root.childNodes).find(node => node.nodeName === 'Content')
    if (root.localName !== 'FinalDraft' || !content) throw new Error('Final Draft 文档缺少剧本正文')
    return bodyText(content as Element)
  }
  const body = root.getElementsByTagNameNS('*', 'body')[0]
  return body ? bodyText(body) : ''
}

/** Inspect declared sizes before invoking an Office parser, including embedded images. */
export function readScriptZip(bytes: Buffer, wanted: (name: string) => boolean = () => false) {
  let count = 0
  let total = 0
  return unzipSync(bytes, { filter(entry) {
    total += entry.originalSize
    if (++count > 20_000 || total > 128 * 1024 * 1024 || entry.originalSize > 64 * 1024 * 1024)
      throw new Error('文档解压后超过读取上限，请拆分文档或移除大型附件。')
    return wanted(entry.name)
  } })
}

/** Only pictures actually embedded in the main Word document can be design
 * references. Do not enumerate unrelated ZIP members, links or deleted assets. */
export function embeddedWordPictures(bytes: Buffer) {
  const main = 'word/document.xml'
  const rels = 'word/_rels/document.xml.rels'
  const files = readScriptZip(bytes, name => name === main || name === rels)
  if (!files[main] || !files[rels]) return []
  const targets = new Map<string, string>()
  for (const relation of Array.from(element(decodeScriptBytes(files[rels])).getElementsByTagNameNS('*', 'Relationship'))) {
    const id = relation.getAttribute('Id')
    const target = relation.getAttribute('Target') || ''
    if (!id || !relation.getAttribute('Type')?.endsWith('/image') ||
        relation.getAttribute('TargetMode')?.toLowerCase() === 'external') continue
    if (/^(?:\/word\/)?media\/[^/\\:\0]{1,180}\.(?:png|jpe?g)$/iu.test(target))
      targets.set(id, target.startsWith('/') ? target.slice(1) : 'word/' + target)
  }
  const pictures = new Set<string>()
  const document = element(decodeScriptBytes(files[main]))
  for (const image of Array.from(document.getElementsByTagNameNS('*', 'blip'))) {
    const id = image.getAttribute('r:embed') || image.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')
    const entry = id && targets.get(id)
    if (entry) pictures.add(entry)
  }
  return [...pictures]
}

export function extractPresentation(bytes: Buffer) {
  const main = 'ppt/presentation.xml'
  const rels = 'ppt/_rels/presentation.xml.rels'
  const files = readScriptZip(bytes, name => name === main || name === rels || /^ppt\/slides\/[^/]+\.xml$/.test(name))
  const xml = (name: string) => {
    if (!files[name]) throw new Error('演示文稿缺少幻灯片数据')
    return element(decodeScriptBytes(files[name]))
  }
  const slides = new Map(Array.from(xml(rels).getElementsByTagNameNS('*', 'Relationship')).map(link => {
    const target = link.getAttribute('Target') || ''
    return [link.getAttribute('Id'), target.startsWith('/') ? target.slice(1) : path.posix.join('ppt', target)]
  }))
  return Array.from(xml(main).getElementsByTagNameNS('*', 'sldId')).map(ref => {
    const target = slides.get(ref.getAttribute('r:id'))
    if (!target) throw new Error('演示文稿的幻灯片引用缺失')
    return bodyText(xml(target))
  }).filter(Boolean).join('\n\n')
}
