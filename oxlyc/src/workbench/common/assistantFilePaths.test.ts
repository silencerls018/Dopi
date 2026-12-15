import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { describe, expect, it } from 'vitest'
import { assistantFileRemarkPlugin } from './assistantFilePaths'

function render(markdown: string) {
  return renderToStaticMarkup(createElement(ReactMarkdown, {
    children: markdown,
    remarkPlugins: [remarkGfm, assistantFileRemarkPlugin],
  }))
}

const path = String.raw`d:\Backup\Documents\Oxlyc V8 Projects\未命名项目 11_15\.oxlyc\native-canvas\workspace\N01-N10_分镜节点提示词.md`
const label = 'N01-N10_分镜节点提示词.md'

describe('assistant file links', () => {
  it('renders the inline-code format of an existing Windows assistant reply using the filename', () => {
    const html = render('**文件：** `' + path + '`')
    expect(html).toContain('data-assistant-path="' + path + '"')
    expect(html).toContain('>' + label + '</a>')
    expect(html).not.toContain('<code>')
  })

  it('retains Windows separators swallowed by CommonMark in plain text and link destinations', () => {
    for (const reply of ['文件：' + path + '。', '[打开](<' + path + '>)']) {
      const html = render(reply)
      expect(html).toContain('data-assistant-path="' + path + '"')
      expect(html).toContain('>' + label + '</a>')
    }
  })

  it('detects multiple plain paths separately, preserves prose, and supports explicit project-relative paths', () => {
    const html = render('文件：/Users/dopi/项目/分镜 1.pdf，./exports/分镜 2.MD 请查收。')
    expect(html).toContain('data-assistant-path="/Users/dopi/项目/分镜 1.pdf"')
    expect(html).toContain('data-assistant-path="./exports/分镜 2.MD"')
    expect(html).toContain('</a> 请查收。')
  })

  it('decodes local file URLs and percent-encoded Markdown destinations exactly once', () => {
    expect(render('[打开](file:///d:/My%20Projects/a%2520b.txt)')).toContain('data-assistant-path="d:/My Projects/a%20b.txt"')
    expect(render('[打开](/home/dopi/My%20Projects/a.md)')).toContain('data-assistant-path="/home/dopi/My Projects/a.md"')
  })

  it('keeps remote URLs and link labels intact', () => {
    const html = render('[D:/local/movie.md](https://example.com/file.md)')
    expect(html).toContain('href="https://example.com/file.md"')
    expect(html).toContain('>D:/local/movie.md</a>')
    expect(html).not.toContain('data-assistant-path')
  })

  it('resolves authored project image embeds while keeping a separate file chip for the written path', () => {
    const asset = 'oxlyc-local://asset/project-123/.oxlyc/drama-media/abc123.png'
    const windows = String.raw`D:\My Projects\.oxlyc\drama-media\abc123.png`
    const html = render('![JACK MILLER 原始垫图](' + asset + ')\n\n`' + windows + '`')
    expect(html).toContain('data-assistant-image="' + asset + '"')
    expect(html).toContain('alt="JACK MILLER 原始垫图"')
    expect(html).not.toContain('src="' + asset)
    expect(html).toContain('data-assistant-path="' + windows + '"')
    expect(html.match(/<img /g)).toHaveLength(1)
  })

  it('supports image references, native file URLs and relative Markdown image destinations', () => {
    const windows = String.raw`D:\My Projects\.oxlyc\A B.png`
    for (const [markdown, expected] of [
      ['![图][ref]\n\n[ref]: <' + windows + '>', windows],
      ['![图](file:///D:/My%20Projects/pic.jpg)', 'D:/My Projects/pic.jpg'],
      ['[![图](assets/角色%20A.webp)](https://example.com/model)', './assets/角色 A.webp'],
    ]) {
      const html = render(markdown)
      expect(html).toContain('data-assistant-image="' + expected + '"')
      expect(html).toContain('alt="图"')
    }
  })

  it('preserves remote Markdown images and excludes unsafe, non-image and traversal destinations from project previews', () => {
    expect(render('![远景](https://example.org/full.png)')).toContain('src="https://example.org/full.png"')
    for (const url of ['javascript:alert.png', 'data:text/plain,pic.png', '//server/pic.png', '../pic.png', './a.svg', 'file://server/photo.jpg']) {
      expect(render('![图](' + url + ')'), url).not.toContain('data-assistant-image')
    }
  })

  it('keeps commands, arbitrary filenames, executable extensions, remote and traversal paths as ordinary text', () => {
    for (const input of [
      '```powershell\nD:/out/movie.md\n```', '`type D:/out/movie.md`', '`script.md.exe`',
      'D:/out/movie.md.exe', '`D:/out/../secrets.txt`', 'file://remote/share/file.md', '`\\\\server\\share\\x.md`', '`file.md`',
    ]) {
      expect(render(input), input).not.toContain('data-assistant-path')
    }
  })
})
