import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SWRConfig, unstable_serialize } from 'swr'
import { expect, it } from 'vitest'
import { DRAMA_ANALYSIS_TOOL, dramaMissingPreviewLink } from '../../../../electron/shared/dramaAnalysisTool'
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

it('保留缺图预览入口，模型漏发链接、压缩附件回执或正常附链接时均只有一个按钮', () => {
  const attachments = ['人物视觉说明.docx', '剧本.docx'].map((label, index) => ({
    id: 'file-' + index, label, status: 'done' as const, toolName: 'oxlyc_read_chat_attachment',
  }))
  function buttons(content: string, dramaMissingProjectId?: string, truncated?: boolean) {
    const html = renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c" message={{
      id: 'reply', role: 'assistant', content, truncated, canvasActivity: [...attachments,
        { id: 'step', toolName: DRAMA_ANALYSIS_TOOL, label: '提交分段工作稿', status: 'done',
          dramaTaskId: taskId, dramaPublished: true, dramaMissingProjectId },
      ],
    }}/>)
    return html.match(/预览缺图批次<\/button>/gu) ?? []
  }
  expect(buttons('已入库，尚未出图。', 'p')).toHaveLength(1)
  expect(buttons('已入库', 'p', true)).toHaveLength(1)
  expect(buttons('[预览缺图批次](' + dramaMissingPreviewLink('p') + ')', 'p')).toHaveLength(1)
  expect(buttons('已入库，尚未出图。', 'another')).toHaveLength(0)
  expect(buttons('已入库，尚未出图。')).toHaveLength(0)
})
