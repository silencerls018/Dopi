import { expect, it } from 'vitest'
import { buildCanvasMcpPrompt } from './canvasMcpPrompt'

it('uses actual MCP discovery and edit tools rather than the legacy renderer tools', () => {
  const prompt = buildCanvasMcpPrompt('agent')
  expect(prompt).toContain('本轮声明的完整 MCP 名称，直接调用')
  expect(prompt).not.toContain('tool_search')
  expect(prompt).toContain('oxlyc_read_canvas')
  expect(prompt).toContain('oxlyc_set_node_prompt')
  expect(prompt).toContain('向指定子项目放置草稿用 oxlyc_scene_canvas')
  expect(prompt).toContain('用 oxlyc_read_canvas 传 targetCanvasId 和 nodeId')
  expect(prompt).toContain('用 oxlyc_set_node_prompt 传相同 targetCanvasId')
  expect(prompt).not.toContain('只操作绑定的当前项目和画布')
  expect(prompt).not.toContain('read_canvas_state')
  expect(prompt).not.toContain('create_canvas_nodes')
  expect(prompt).toContain('修改后重新读取')
})
it('preserves chat and refinement restrictions', () => {
  expect(buildCanvasMcpPrompt('chat')).toContain('只回答，不调用工具')
  expect(buildCanvasMcpPrompt('refine')).toContain('只修改选中节点')
  expect(buildCanvasMcpPrompt('refine')).toContain('不得创建、删除或生成')
})
