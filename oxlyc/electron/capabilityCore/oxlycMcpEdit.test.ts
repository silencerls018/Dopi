import { expect, it, vi } from 'vitest'
import { createMcpProtocol } from './mcpProtocol'
import { addNodes, connectNodes, emptyCanvasSnapshot, readCanvas, setNodePrompt } from './canvasGraph'

it('reads, edits and reads back text through MCP without changing IDs, other nodes, edges or generating', async () => {
  const built = addNodes(emptyCanvasSnapshot(), [
    { kind: 'text', title: '提示词一', prompt: '原文：女人站在窗边。' },
    { kind: 'video', title: '视频', prompt: '保持原文' },
  ])
  let snapshot = connectNodes(built.snapshot, [{ source: built.ids[0], target: built.ids[1] }]).snapshot
  const original = structuredClone(snapshot)
  const responses: Array<{ id?: unknown; result?: unknown; error?: unknown }> = []
  const invoke = vi.fn(async (method: string, params: Record<string, unknown>) => {
    expect(params.projectId).toBe('current-project')
    if (method === 'canvas.read') return readCanvas(snapshot)
    if (method === 'canvas.setPrompt') {
      const updated = setNodePrompt(snapshot, String(params.nodeId), String(params.prompt), params.title as string | undefined)
      snapshot = updated.snapshot
      return { changed: updated.changed }
    }
    throw new Error(`Unexpected operation ${method}`)
  })
  const protocol = createMcpProtocol({ send: (message) => responses.push(message as typeof responses[number]), invoke, isAppOpen: () => true })
  const call = async (id: number, name: string, args: Record<string, unknown>) => {
    protocol.handleIncoming({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
    await vi.waitFor(() => expect(responses.some((r) => r.id === id)).toBe(true))
    expect(responses.find((r) => r.id === id)?.error).toBeUndefined()
  }
  await call(1, 'oxlyc_read_canvas', { projectId: 'current-project' })
  await call(2, 'oxlyc_set_node_prompt', { projectId: 'current-project', nodeId: built.ids[0], prompt: '修改后：女人坐在窗边。' })
  await call(3, 'oxlyc_read_canvas', { projectId: 'current-project' })
  expect(snapshot.nodes[0]).toEqual({ ...original.nodes[0], prompt: '修改后：女人坐在窗边。',
    contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '修改后：女人坐在窗边。' }] }] },
  })
  expect(snapshot.nodes[1]).toEqual(original.nodes[1])
  expect(snapshot.edges).toEqual(original.edges)
  expect(invoke.mock.calls.map(([method]) => method)).toEqual(['canvas.read', 'canvas.setPrompt', 'canvas.read'])
  expect(JSON.stringify(responses.find((r) => r.id === 3))).toContain('修改后：女人坐在窗边。')
})
