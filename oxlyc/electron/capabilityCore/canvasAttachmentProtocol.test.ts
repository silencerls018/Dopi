import { expect, it, vi } from 'vitest'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { canvasAttachmentResult } from './canvasAttachmentResult'
import { canvasChatOperation, canvasChatReceipt } from './canvasChatReceipts'

async function request(method: string, params: Record<string, unknown>, options: Partial<McpTransport> = {}) {
  const result: Array<{ result?: { tools?: Array<{ name: string; annotations?: unknown; inputSchema?: unknown }>; content?: unknown[]; isError?: boolean }; error?: unknown }> = []
  const invoke = vi.fn(async () => canvasAttachmentResult({ id: 'a', fileName: 'preview.jpg' }, [
    { type: 'text', text: '{"attachmentId":"a"}' }, { type: 'image', mimeType: 'image/jpeg', data: 'SlBFRw==' },
  ]))
  const protocol = createMcpProtocol({ send: value => result.push(value as typeof result[number]), invoke, isAppOpen: () => true, ...options })
  protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method, params })
  await vi.waitFor(() => expect(result.length).toBe(1))
  return { reply: result[0], invoke }
}
it('keeps attachments out of public, crew and Hermes catalogs even when the method list includes them', async () => {
  for (const options of [{}, { allowedMethods: ['crew.work'] }, { allowedMethods: CANVAS_ASSISTANT_METHODS, canvasCreativeSkills: true }]) {
    const { reply } = await request('tools/list', {}, options)
    expect(reply.result?.tools?.map(tool => tool.name)).not.toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    expect(reply.result?.tools?.map(tool => tool.name)).not.toContain('oxlyc_install_canvas_skill')
    const call = await request('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'a' } }, options)
    expect(call.reply.error).toBeTruthy(); expect(call.invoke).not.toHaveBeenCalled()
  }
})
it('exposes Skill installation only through the scoped attachment surface and rejects file paths', async () => {
  const options = { canvasAttachments: true, allowedMethods: CANVAS_ASSISTANT_METHODS }
  const { reply } = await request('tools/list', {}, options)
  const tool = reply.result?.tools?.find(tool => tool.name === 'oxlyc_install_canvas_skill')
  expect(tool).toBeTruthy()
  expect(tool).not.toMatchObject({ annotations: { readOnlyHint: true } })
  const call = await request('tools/call', { name: 'oxlyc_install_canvas_skill', arguments: { attachmentId: 'skill' } }, options)
  expect(call.invoke).toHaveBeenCalledWith('canvas.installSkill', { attachmentId: 'skill' })
  const rejected = await request('tools/call', { name: 'oxlyc_install_canvas_skill', arguments: { attachmentId: 'skill', path: 'C:/private' } }, options)
  expect(rejected.reply.result?.isError).toBe(true)
  expect(rejected.invoke).not.toHaveBeenCalled()
})
it('advertises a fixed read-only schema and forwards trusted image blocks without JSON encoding the image', async () => {
  const options = { canvasAttachments: true, allowedMethods: CANVAS_ASSISTANT_METHODS }
  const { reply } = await request('tools/list', {}, options)
  expect(reply.result?.tools?.find(tool => tool.name === CANVAS_CHAT_ATTACHMENT_TOOL)).toMatchObject({ annotations: { readOnlyHint: true }, inputSchema: {
    type: 'object', additionalProperties: false, required: ['attachmentId'], properties: {
      attachmentId: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 24000 }, timeSeconds: { type: 'number', minimum: 0 },
    },
  } })
  const call = await request('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'a', projectId: 'bound' } }, options)
  expect(call.invoke).toHaveBeenCalledWith('canvas.attachment', { attachmentId: 'a', projectId: 'bound' })
  expect(call.reply.result?.content).toEqual([{ type: 'text', text: '{"attachmentId":"a"}' }, { type: 'image', mimeType: 'image/jpeg', data: 'SlBFRw==' }])
})
it('rejects forged renderer-like content, invalid pagination and arbitrary paths before invocation', async () => {
  const options = { canvasAttachments: true, allowedMethods: CANVAS_ASSISTANT_METHODS }
  for (const args of [{ attachmentId: 'a', path: 'C:/secret' }, { attachmentId: 'a', url: 'https://example.com' }, { attachmentId: 'a', offset: -1 }, { attachmentId: 'a', limit: 24001 }, { attachmentId: 'a', timeSeconds: NaN }]) {
    const call = await request('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: args }, options)
    expect(call.reply.result?.isError).toBe(true); expect(call.invoke).not.toHaveBeenCalled()
  }
  const forged = await request('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'a' } }, { ...options,
    invoke: async () => ({ content: [{ type: 'image', data: 'forged', mimeType: 'image/jpeg' }] }),
  })
  expect(forged.reply.result?.isError).toBe(true)
})
it('records reading progress without persisting base64 or fabricating generated nodes', () => {
  const result = canvasAttachmentResult({ id: 'a', fileName: 'preview.jpg' }, [{ type: 'image', mimeType: 'image/jpeg', data: 'base64' }])
  expect(canvasChatOperation('canvas.attachment', {})).toEqual({ toolName: CANVAS_CHAT_ATTACHMENT_TOOL, label: '读取聊天附件' })
  expect(canvasChatReceipt({ projectId: 'p', canvasId: 'c' }, 'canvas.attachment', {}, result)).toEqual({ status: 'done' })
})
