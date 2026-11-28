import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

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
    const canvas = source('../generationCanvas/components/AssistantTimeline.tsx')

    expect(canvas).toContain('overflow-y-auto overflow-x-hidden')
    expect(canvas).toContain('[&>*]:shrink-0')
  })

  it('renders the human summary as separated paragraphs', () => {
    const activity = source('./crewActivity.tsx')

    expect(activity).toContain("humanSummary.split(/\\n{2,}/)")
    expect(activity).toContain('gap-2.5')
  })
})
