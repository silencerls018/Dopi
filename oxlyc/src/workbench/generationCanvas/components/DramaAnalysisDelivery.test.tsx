import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SWRConfig, unstable_serialize } from 'swr'
import { expect, it } from 'vitest'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

const taskId = 'a'.repeat(64)
const progress = '已交稿 1 / 1 段'
function note(receipt: string, summaries: { taskId: string; status: string }[] = []) {
  const cacheKey = unstable_serialize(['canvas-drama-deliveries', 'p'])
  const html = renderToStaticMarkup(<SWRConfig value={{ fallback: { [cacheKey]: summaries } }}>
    <CanvasAssistantMessage projectId="p" canvasId="c" message={{ id: 'reply', role: 'assistant', content: '已经交稿入库',
      canvasActivity: [{ id: 'step', toolName: DRAMA_ANALYSIS_TOOL, label: '提交分段工作稿', status: 'done', dramaTaskId: taskId, message: receipt }],
    }}/>
  </SWRConfig>)
  return html.match(/<section[^>]*aria-label="拆解交稿回执"[^>]*>[\s\S]*?<\/section>/u)?.[0]
}

it('shows current project state on old count-only receipts outside the collapsed tool history', () => {
  expect(note(progress, [{ taskId, status: 'ready' }])).toContain('待入库')
  expect(note(progress, [{ taskId, status: 'analysis' }])).toContain('分析草稿待审核')
  expect(note(progress, [{ taskId, status: 'published' }])).toContain('本次拆解成果已入库')
  const otherTask = note(progress, [{ taskId: 'b'.repeat(64), status: 'published' }])
  expect(otherTask).toContain(progress)
  expect(otherTask).not.toContain('已入库')
  expect(note('已交稿 0 / 1 段')).toBeUndefined()
})

it('preserves the host receipt when a current status cannot be verified', () => {
  expect(note(progress + ' · 工作稿已通过校验，待入库。')).toContain('待入库')
  expect(note(progress)).not.toContain('全剧资产库当前状态')
})
