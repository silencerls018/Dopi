import { describe, expect, it, vi } from 'vitest'
import { doubaoCanvasToolReceipt, parseDoubaoCanvasDecision, validateDoubaoCanvasCalls } from './doubaoProtocol'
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
  it('accepts plain chat without interpreting text or recovering malformed calls', () => {
    for (const text of ['明月照山川。', '42', '```prompt\n海风，晴天。\n```'])
      expect(parseDoubaoCanvasDecision(text, tools, false, true)).toEqual({ content: text, calls: [] })
    for (const text of [' ', '{"content":"未闭合', '结果是\n{"tool_calls":[', '<tool_call>read()</tool_call>',
      '先调用 oxlyc_canvas_run', '```json\n{"name":"read"\n```', '{"content":"继续","tool_calls":[{"name":"unknown","arguments":{}}]}'])
      expect(() => parseDoubaoCanvasDecision(text, tools, false, true)).toThrow()
    expect(() => parseDoubaoCanvasDecision('明月照山川。', tools, true, true)).toThrow()
    expect(parseDoubaoCanvasDecision('{"content":"继续","tool_calls":[{"name":"read","arguments":{}}]}', tools, false, true)
      .calls).toHaveLength(1)
  })
  it('passes a standalone resource request to the breakdown host without executing any tool', () => {
    const body = '{"readBreakdownResource":["script/current","references/data"]}'
    expect(parseDoubaoCanvasDecision(body, tools, true)).toEqual({ content: body, calls: [] })
    expect(() => parseDoubaoCanvasDecision(body, tools)).toThrow()
    expect(() => parseDoubaoCanvasDecision('{"readBreakdownResource":"x","tool_calls":[]}', tools, true)).toThrow()
  })
  it('does not pretend a text-only endpoint can inspect image bytes', () => {
    const result = doubaoCanvasToolReceipt({ content: [{ type: 'text', text: 'real receipt' }, { type: 'image', data: 'SECRET_BASE64', mimeType: 'image/png' }] })
    expect(JSON.stringify(result)).not.toContain('SECRET_BASE64')
    expect(result.content[0]).toEqual({ type: 'text', text: 'real receipt' })
    expect(result.content[1]).toHaveProperty('originalType', 'image')
  })
  it('checks the actual project and canvas inside JSON-string directory calls before execution', async () => {
    const client = { listTools: async () => tools, callTool: vi.fn() }
    const scope = { projectId: 'p', canvasId: 'c' }
    const check = (json: string) => validateDoubaoCanvasCalls([{ name: 'oxlyc_canvas_run', arguments: { name: 'read', arguments: json } }], scope, client)
    await expect(check(JSON.stringify(scope))).resolves.toBeUndefined()
    await expect(check('{"projectId":"different"}')).rejects.toThrow('不能操作其他项目')
    await expect(check('{"canvasId":"different"}')).rejects.toThrow('不能操作其他画布')
    await expect(check('{"projectId":"p"')).rejects.toThrow('本次未执行')
    expect(client.callTool).not.toHaveBeenCalled()
  })
})
