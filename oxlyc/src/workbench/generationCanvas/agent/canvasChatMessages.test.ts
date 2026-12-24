import { describe, expect, it } from 'vitest'
import type { CanvasChatActivity, CanvasChatReference } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { applyCanvasChatActivity, canvasChoicePrompt, settleCanvasChatActivities, writingChoiceInstruction } from './canvasChatMessages'
import { canvasWritingFilter } from '../../../../electron/shared/canvasWritingFilter'
import { writingSkillReply } from '../../../../electron/shared/canvasChat'

const scope = { projectId: 'p', canvasId: 'c' }
const reference: CanvasChatReference = { ...scope, kind: 'node', id: 'n', label: '角色卡.png' }
const base: WorkbenchAiMessage = { id: 'reply', role: 'assistant', content: '已生成角色卡.png' }
const event: CanvasChatActivity = { id: 'call', toolName: 'oxlyc_generate', label: '生成图片', status: 'running', references: [reference] }

describe('canvas chat receipts', () => {
  it('restores the same image criteria for a real writing skill answer only on the original canvas', () => {
    const content = '把资产库里没生成的场景和道具的提示词都写出来'
    const question = { id: 'q', originCanvasId: 'c', prompt: '本次全剧资产使用哪套写词规则？', writingSkillPicker: true as const,
      options: [{ id: 'writer-0', label: '忽略其他条件，写全部', value: writingSkillReply('user:one') }] }
    const history: WorkbenchAiMessage[] = [
      { role: 'user', id: 'first', content, canvasRequest: { canvasId: 'c' } },
      { ...base, status: 'done', canvasActivity: [{ ...event, toolName: 'oxlyc_asset_prompt_rewrite', status: 'done', kind: 'question', question }] },
    ]
    const choice = { messageId: base.id, questionId: question.id, optionId: question.options[0].id }
    const text = canvasChoicePrompt(question.prompt, question.options[0].value)
    const instruction = writingChoiceInstruction(history, 'c', text, choice)
    expect(instruction).toBe(content + '\n' + text)
    expect(canvasWritingFilter(instruction!)).toEqual({ categories: ['scene', 'prop'], missing: 'image' })
    expect(writingChoiceInstruction(history, 'c', text + '无关内容', choice)).toBeUndefined()
    expect(writingChoiceInstruction(history, 'c', text, { ...choice, questionId: 'old' })).toBeUndefined()
    expect(writingChoiceInstruction(history, 'another', text, choice)).toBeUndefined()
    expect(writingChoiceInstruction([...history, base], 'c', text, choice)).toBeUndefined()
  })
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
  it('preserves only successful same-project node prompt edits from another canvas', () => {
    const target = { ...reference, canvasId: '01B' }
    const references: CanvasChatReference[] = [target, { ...target, kind: 'group' }, { ...target, projectId: 'other' }]
    const edit: CanvasChatActivity = { ...event, toolName: 'oxlyc_set_node_prompt', status: 'done', references }
    const completed = applyCanvasChatActivity(base, edit, scope)
    expect(completed.canvasReferences).toEqual([target])
    expect(completed.canvasActivity![0].references).toEqual([target])
    for (const update of [{ status: 'running' }, { status: 'error' }, { status: 'cancelled' }, { kind: 'notice' },
      { toolName: 'oxlyc_read_canvas' }, { toolName: 'oxlyc_generate' }] as const) {
      const rejected = applyCanvasChatActivity(base, { ...edit, ...update }, scope)
      expect(rejected.canvasActivity![0].references).toEqual([])
      expect(rejected.canvasReferences).toBeUndefined()
    }
  })
  it('retains completed results when a later operation is stopped, without reporting it as successful', () => {
    const done = applyCanvasChatActivity(base, { ...event, status: 'done' }, scope)
    const pending = applyCanvasChatActivity(done, { ...event, id: 'second' }, scope)
    const stopped = settleCanvasChatActivities(pending, 'cancelled')
    expect(stopped.canvasActivity!.map(item => item.status)).toEqual(['done', 'cancelled'])
    expect(stopped.canvasReferences).toEqual([reference])
    expect(settleCanvasChatActivities(pending, 'done').canvasActivity![1].status).toBe('cancelled')
  })
  it('keeps every ordinary image on the recorded delivery canvas when it differs from the chat canvas', () => {
    const target = { ...reference, canvasId: 'subproject' }
    const second = { ...target, id: 'second' }
    const receipt: CanvasChatActivity = { ...event, status: 'done', targetCanvasId: target.canvasId, references: [
      target, second, reference, { ...target, canvasId: 'another' }, { ...target, projectId: 'foreign' }, { ...target, kind: 'group' },
    ] }
    const result = applyCanvasChatActivity(base, receipt, scope)
    expect(result.canvasReferences).toEqual([target, second])
    expect(result.canvasActivity?.[0]).toMatchObject({ targetCanvasId: target.canvasId, references: [target, second] })
  })
  it('offers the delivered blocking image from the originating chat and keeps other-project and group references out', () => {
    const target = { ...reference, canvasId: '01B' }
    const receipt: CanvasChatActivity = { ...event, status: 'done', blockingForVideoNodeId: 'video-shot', references: [
      target, { ...target, kind: 'group' }, { ...target, projectId: 'other-project' },
    ] }
    expect(applyCanvasChatActivity(base, receipt, scope).canvasReferences).toEqual([target])
    for (const update of [{ kind: 'notice' }, { status: 'error' }, { status: 'running' }, { blockingForVideoNodeId: '' }] as const) {
      const message = applyCanvasChatActivity(base, { ...receipt, ...update }, scope)
      expect(message.canvasReferences).toBeUndefined()
      expect(message.canvasActivity![0].references).toEqual([])
    }
  })
})
