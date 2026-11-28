import { describe, expect, it } from 'vitest'
import type { CanvasChatActivity, CanvasChatReference } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { applyCanvasChatActivity, settleCanvasChatActivities } from './canvasChatMessages'

const scope = { projectId: 'p', canvasId: 'c' }
const reference: CanvasChatReference = { ...scope, kind: 'node', id: 'n', label: '角色卡.png' }
const base: WorkbenchAiMessage = { id: 'reply', role: 'assistant', content: '已生成角色卡.png' }
const event: CanvasChatActivity = { id: 'call', toolName: 'oxlyc_generate', label: '生成图片', status: 'running', references: [reference] }

describe('canvas chat receipts', () => {
  it('persists fee notices without claiming a generation result or changing the reply text', () => {
    const updated = applyCanvasChatActivity(base, { ...event, id: 'fee', kind: 'notice', status: 'done', message: '本次生成可能消耗额度' }, scope)
    expect(updated.canvasActivity![0]).toMatchObject({ kind: 'notice', message: '本次生成可能消耗额度' })
    expect(updated.content).toBe(base.content)
    expect(updated.canvasReferences).toBeUndefined()
  })
  it('does not turn model claims or pending/failed receipts into result cards', () => {
    expect(settleCanvasChatActivities(base, 'done')).toBe(base)
    const pending = applyCanvasChatActivity(base, event, scope)
    expect(pending.canvasReferences).toBeUndefined()
    const failed = applyCanvasChatActivity(pending, { ...event, status: 'error', message: '生成失败' }, scope)
    expect(failed.canvasReferences).toBeUndefined()
    expect(failed.canvasActivity).toHaveLength(1)
    expect(failed.canvasActivity![0].status).toBe('error')
  })
  it('updates one operation in place, deduplicates real results and ignores late starts', () => {
    const pending = applyCanvasChatActivity(base, event, scope)
    const completed = applyCanvasChatActivity(pending, { ...event, status: 'done' }, scope)
    const duplicate = applyCanvasChatActivity(completed, { ...event, status: 'done' }, scope)
    expect(duplicate.canvasReferences).toEqual([reference])
    expect(duplicate.canvasActivity).toHaveLength(1)
    expect(applyCanvasChatActivity(duplicate, event, scope)).toBe(duplicate)
  })
  it('rejects references to a different project or canvas, even when IDs and labels match', () => {
    const updated = applyCanvasChatActivity(base, { ...event, status: 'done', references: [
      reference, { ...reference, projectId: 'other' }, { ...reference, canvasId: 'other' },
    ] }, scope)
    expect(updated.canvasReferences).toEqual([reference])
    expect(updated.canvasActivity![0].references).toEqual([reference])
  })
  it('retains completed results when a later operation is stopped, without reporting it as successful', () => {
    const done = applyCanvasChatActivity(base, { ...event, status: 'done' }, scope)
    const pending = applyCanvasChatActivity(done, { ...event, id: 'second' }, scope)
    const stopped = settleCanvasChatActivities(pending, 'cancelled')
    expect(stopped.canvasActivity!.map(item => item.status)).toEqual(['done', 'cancelled'])
    expect(stopped.canvasReferences).toEqual([reference])
    expect(settleCanvasChatActivities(pending, 'done').canvasActivity![1].status).toBe('cancelled')
  })
})
