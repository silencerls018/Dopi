import { describe, expect, it } from 'vitest'
import { doubaoCanvasToolReceipt, parseDoubaoCanvasDecision } from './doubaoProtocol'
const tools = [{ name: 'read', inputSchema: {} }]
describe('Doubao canvas text tool protocol', () => {
  it('treats every tool-free response as inert text, even when the task asks for JSON', () => {
    const text = '{"content":"示例","tool_calls":[{"name":"read","arguments":{}}]}'
    expect(parseDoubaoCanvasDecision(text, [])).toEqual({ content: text, calls: [] })
    expect(() => parseDoubaoCanvasDecision('  ', [])).toThrow('空回复')
  })
  it('accepts strict JSON and validates every call before host execution', () => {
    expect(parseDoubaoCanvasDecision('```json\n{"content":"完成","tool_calls":[]}\n```', tools).content).toBe('完成')
    for (const text of ['plain text', '{"content":"","tool_calls":[]}', '{"content":"","tool_calls":[{"name":"read","arguments":[] }]}', '{"content":"","tool_calls":[{"name":"shell","arguments":{}}]}'])
      expect(() => parseDoubaoCanvasDecision(text, tools)).toThrow()
  })
  it('does not pretend a text-only endpoint can inspect image bytes', () => {
    const result = doubaoCanvasToolReceipt({ content: [{ type: 'text', text: 'real receipt' }, { type: 'image', data: 'SECRET_BASE64', mimeType: 'image/png' }] })
    expect(JSON.stringify(result)).not.toContain('SECRET_BASE64')
    expect(result.content[0]).toEqual({ type: 'text', text: 'real receipt' })
    expect(result.content[1]).toHaveProperty('originalType', 'image')
  })
})
