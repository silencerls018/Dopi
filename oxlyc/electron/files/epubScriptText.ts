import path from 'node:path'
import { DOMParser } from '@xmldom/xmldom'
import { decodeScriptBytes, readScriptMarkup, readScriptZip } from './scriptMarkup'

function readMetadata(bytes: Buffer, name: string) {
  const file = readScriptZip(bytes, entry => entry === name)[name]
  if (!file) throw new Error('EPUB 缺少阅读目录或书籍清单。')
  const xml = decodeScriptBytes(file)
  if (/<!ENTITY\b/i.test(xml)) throw new Error('EPUB 目录包含自定义 XML 实体。')
  const doc = new DOMParser({ onError(level) {
    if (level !== 'warning') throw new Error('EPUB 的阅读目录损坏。')
  } }).parseFromString(xml, 'application/xml')
  if (!doc.documentElement) throw new Error('EPUB 的阅读目录为空。')
  return doc.documentElement
}

/** Resolve references inside the archive, respecting the OPF directory and escaped filenames. */
function archivePath(directory: string, href: string) {
  const local = decodeURIComponent(href.split(/[?#]/, 1)[0])
  if (!local || /^[a-z][\w+.-]*:|^\/|\\/i.test(local) || Array.from(local).some(character => character.charCodeAt(0) < 32)) {
    throw new Error('EPUB 中的章节位置不是相对文件路径。')
  }
  const resolved = path.posix.join(directory, local)
  if (resolved === '..' || resolved.startsWith('../')) throw new Error('EPUB 中的章节位置超出书籍范围。')
  return resolved
}

export function extractEpubScript(bytes: Buffer): string {
  const container = readMetadata(bytes, 'META-INF/container.xml')
  const packages = Array.from(container.getElementsByTagNameNS('*', 'rootfile'))
  const rootfile = packages.find(item => item.getAttribute('media-type') === 'application/oebps-package+xml') ?? packages[0]
  const packagePath = archivePath('', rootfile?.getAttribute('full-path') ?? '')
  const opf = readMetadata(bytes, packagePath)
  const manifest = opf.getElementsByTagNameNS('*', 'manifest')[0]
  const spine = opf.getElementsByTagNameNS('*', 'spine')[0]
  if (!manifest || !spine) throw new Error('EPUB 缺少章节清单或阅读顺序。')
  const items = new Map(Array.from(manifest.getElementsByTagNameNS('*', 'item'), item => [item.getAttribute('id'), item]))
  const chapters: string[] = []
  for (const ref of Array.from(spine.getElementsByTagNameNS('*', 'itemref'))) {
    const id = ref.getAttribute('idref')
    const item = id && items.get(id)
    if (!item) throw new Error('EPUB 阅读目录引用了缺失的章节。')
    if (['application/xhtml+xml', 'text/html'].includes(item.getAttribute('media-type') ?? '')) {
      chapters.push(archivePath(path.posix.dirname(packagePath), item.getAttribute('href') ?? ''))
    }
  }
  const wanted = new Set(chapters)
  const files = readScriptZip(bytes, entry => wanted.has(entry))
  const texts: string[] = []
  const chapterTexts = new Map<string, string>()
  let characters = 0
  for (const name of chapters) {
    let text = chapterTexts.get(name)
    if (text === undefined) {
      const file = files[name]
      if (!file) throw new Error('EPUB 章节文件缺失。')
      const markup = decodeScriptBytes(file)
      if (!/<(?:[\w.-]+:)?body\b/i.test(markup)) throw new Error('EPUB 章节缺少可读正文，请检查文件是否损坏或加密。')
      text = readScriptMarkup(markup, 'html')
      chapterTexts.set(name, text)
    }
    if (!text) continue
    characters += text.length + (texts.length ? 2 : 0)
    if (characters > 2_000_000) throw new Error('剧本正文超过 200 万字符，请按集拆分后导入。')
    texts.push(text)
  }
  return texts.join('\n\n')
}
