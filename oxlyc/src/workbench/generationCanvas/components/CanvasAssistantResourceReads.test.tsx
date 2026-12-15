import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../../../electron/shared/canvasAttachments'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../../../../electron/shared/canvasCreativeSkills'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

function render(canvasActivity: CanvasChatActivity[]) {
  return renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c" attachmentReply onRetry={() => {}}
    message={{ id: 'reply', role: 'assistant', content: '已读取本轮技能', status: 'done', canvasActivity }} />)
}

const denied: CanvasChatActivity = { id: 'a', toolName: CANVAS_CHAT_ATTACHMENT_TOOL, label: '读取聊天附件',
  status: 'error', message: '本轮无法使用该附件。' }
const skill: CanvasChatActivity = { id: 's', toolName: CANVAS_CREATIVE_SKILL_TOOL, label: '读取专业技能', status: 'done' }

it('groups consecutive identical read failures while keeping counts, recovery and history', () => {
  const events = [...Array.from({ length: 5 }, (_, i) => Object.freeze({ ...denied, id: String(i) })), skill]
  const html = render(events)
  expect(html).toContain('6 步')
  expect(html).toContain('5 次失败')
  expect(html).toContain('读取聊天附件 × 5')
  expect(html.match(/本轮无法使用该附件/g)).toHaveLength(1)
  expect(html).toContain('读取专业技能')
  expect(html).toContain('重发原消息')
  expect(events).toHaveLength(6)
})

it('keeps distinct failures and writes separate and never offers attachment-only retry after a write', () => {
  const write = { ...denied, id: 'w', toolName: 'oxlyc_generate', label: '生成素材' }
  const html = render([denied, { ...denied, id: 'b', message: '找不到附件文件。' }, skill, { ...denied, id: 'c' }, write, { ...write, id: 'x' }])
  expect(html.match(/读取聊天附件/g)).toHaveLength(3)
  expect(html.match(/生成素材/g)).toHaveLength(2)
  expect(html).not.toContain('重发原消息')
})
