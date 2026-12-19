import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import '../../i18n'
import { OxlycMarkdown } from '../common/OxlycMarkdown'

function source(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8')
}

describe('chat text wrapping', () => {
  it('wraps markdown, code, tables, and message bubbles inside the chat width', () => {
    const markdown = source('../common/OxlycMarkdown.tsx')
    const messages = source('./AssistantMessageView.tsx')

    expect(markdown).toContain('overflow-x-hidden break-words [overflow-wrap:anywhere]')
    expect(markdown).toContain('whitespace-pre-wrap break-words [overflow-wrap:anywhere]')
    expect(markdown).toContain('w-full table-fixed')
    expect(markdown).not.toContain('overflow-x-auto')
    expect(messages).toContain('whitespace-pre-wrap break-words [overflow-wrap:anywhere]')
    expect(messages).toContain('shrink-0 overflow-visible')
    expect(messages).not.toContain('max-w-[88%] overflow-x-hidden')
  })

  it('allows only vertical scrolling in the canvas chat thread', () => {
    const canvas = source('../generationCanvas/components/CanvasAssistantPanel.tsx')
    const css = source('../generationCanvas/styles/canvasAssistant.css')
    const thread = css.match(/\.canvas-assistant__messages\s*\{([^}]+)\}/)?.[1]

    expect(canvas).toContain('className="canvas-assistant__messages"')
    expect(thread).toMatch(/overflow-y:\s*auto/)
    expect(thread).toMatch(/overflow-x:\s*hidden/)
    expect(css).toMatch(/\.canvas-assistant__messages\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/)
  })

  it('keeps paragraph breaks in compact assistant replies', () => {
    const html = renderToStaticMarkup(createElement(OxlycMarkdown, { compact: true, children: '镜头清单\n\nCUT-01' }))
    expect(html).toMatch(/镜头清单<\/p>\s*<p\b[^>]*>CUT-01/)
  })
})
