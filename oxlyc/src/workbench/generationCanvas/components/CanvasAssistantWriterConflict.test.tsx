import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

const id = '00000000-0000-7000-8000-000000000001'
const conflict = 'thread ' + id + ' already has an active writer'
const legacy = 'Codex：Codex：无法恢复原生会话，原记录已保留；请重试或新建对话。Codex：Codex：' + conflict
function render(content: string, status: WorkbenchAiMessage['status'] = 'error') {
  const message: WorkbenchAiMessage = Object.freeze({ id: 'reply', role: 'assistant', content, status })
  return renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c" message={message} onRetry={() => {}} />)
}

it.each([
  [legacy, '另一个 Codex 连接'],
  ['Codex：无法恢复原生会话，原记录已保留。原因是 Codex：' + conflict, '另一个 Codex 连接'],
  ['Codex：Codex：原生会话中的上一轮仍在执行。请等它结束后再发送本条消息。', '请等上一轮结束后'],
  ['原生会话正被占用，未能核实可接续的历史。原记录已保留。', '查看上一轮的进度'],
])('renders the applicable retry instruction for a writer conflict', (error, instruction) => {
  const html = render(error)
  expect(html).toContain(instruction)
  expect(html).toContain('>在当前对话重试</button>')
  expect(html).not.toContain(id)
  expect(html).not.toContain('Codex：')
})

it('preserves ordinary errors, quoted diagnostics and successful messages literally', () => {
  const other = 'Codex：无法恢复原生会话，原记录已保留。原因是服务断开'
  for (const message of [other, '日志节选：' + conflict]) {
    const html = render(message)
    expect(html).toContain(message)
    expect(html).toContain('>重发原消息</button>')
  }
  expect(render(legacy, 'done')).toContain(legacy)
})
