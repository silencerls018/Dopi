import { expect, it } from 'vitest'
import type { WorkflowSnapshot } from '../../../../../electron/comfyui/workflowContract'
import { workflowRunFeedback } from './workflowRunFeedback'

it('reports a visible outcome even when refreshing changes no record', () => {
  const value: WorkflowSnapshot = { version: 1, revision: 1, baseUrl: 'http://localhost:8188', title: 'test', graph: null, editorOpen: false, updatedAt: 1, runs: [] }
  expect(workflowRunFeedback(value)).toContain('状态已刷新')
  value.runs = [{ id: 'old', baseUrl: value.baseUrl, state: 'not_found', createdAt: 1, updatedAt: 1, outputs: [] }]
  expect(workflowRunFeedback(value)).toContain('可以运行')
  value.runs[0].state = 'recoverable'
  expect(workflowRunFeedback(value, new Set(['old']))).toContain('状态仍待确认')
  value.runs[0].state = 'completed'
  expect(workflowRunFeedback(value, new Set(['old']))).toContain('本次没有重复提交')
  expect(workflowRunFeedback(value, new Set())).toContain('已完成')
})
