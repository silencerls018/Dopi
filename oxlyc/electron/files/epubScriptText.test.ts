import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { extractEpubScript } from './epubScriptText'

const xhtml = (body: string) => strToU8(
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>书籍标题</title></head><body>${body}</body></html>`,
)

function makeBook(firstHref = 'first%20scene.xhtml#scene', firstBody = '<h1>第一场</h1><p>林岚推开门。</p>', secondBody = '<p>第二场</p>') {
  return Buffer.from(zipSync({
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
      <rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`),
    'OPS/book.opf': strToU8(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">test-book</dc:identifier><dc:title>两场戏</dc:title><dc:language>zh</dc:language></metadata>
      <manifest>
        <item id="s2" href="../text/second.xhtml" media-type="application/xhtml+xml"/>
        <item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>
        <item id="s1" href="${firstHref}" media-type="application/xhtml+xml"/>
      </manifest>
      <spine><itemref idref="s1"/><itemref idref="s2"/></spine>
    </package>`),
    'text/second.xhtml': xhtml(secondBody),
    'OPS/nav.xhtml': xhtml('<p>阅读目录</p>'),
    'OPS/first scene.xhtml': xhtml(firstBody),
  }))
}

describe('extractEpubScript', () => {
  it('reads visible chapter text in spine order using the OPF-relative file references', () => {
    expect(extractEpubScript(makeBook())).toBe('第一场\n林岚推开门。\n\n第二场')
  })

  it.each(['%2e%2e/../outside.xhtml', 'https://example.com/chapter.xhtml', '../%5Coutside.xhtml'])(
    'rejects an invalid chapter reference %s', href => {
      expect(() => extractEpubScript(makeBook(href))).toThrow(/章节位置/)
    },
  )

  it('enforces the character limit across separate chapters', () => {
    const body = '<p>' + 'a'.repeat(1_000_000) + '</p>'
    expect(() => extractEpubScript(makeBook(undefined, body, body))).toThrow(/200 万字符/)
  })
})
