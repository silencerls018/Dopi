import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

it('shows an unresolved choice once below the results it follows', () => {
  const html = renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c" onQuestionReply={() => {}}
    message={{ id: 'm', role: 'assistant', content: '已创建前两场。',
      canvasReferences: Array.from({ length: 7 }, (_, i) => ({
        kind: 'node', projectId: 'p', canvasId: 'c', id: 'shot-' + i,
      })),
      canvasActivity: [{ id: 'a', toolName: 'oxlyc_ask_user', kind: 'question', status: 'done',
        label: '确认操作或范围', question: { id: 'q', prompt: '片头有重名，选哪一项？', originCanvasId: 'c',
          options: [{ id: 'a', label: '片头图片', value: '图片' }, { id: 'b', label: '片头视频', value: '视频' }] } }],
    }} />)
  expect(html).toContain('本轮画布结果')
  expect(html.indexOf('片头有重名')).toBeGreaterThan(html.indexOf('本轮画布结果'))
  expect(html.match(/片头视频/gu)).toHaveLength(1)
  expect(html).toContain('片头图片')
})
