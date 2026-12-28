import { describe, expect, it, vi } from 'vitest'
import type { NativeCanvasSteer } from '../../shared/nativeCanvas'
import type { NativeCanvasTurnInput } from './runtime'
import { runInterruptibleTurn } from './interruptibleTurn'

function fixture() {
  const controller = new AbortController()
  const ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>()
  const input: NativeCanvasTurnInput = { agent: 'doubao', projectRoot: '/project', projectId: 'p', canvasId: 'c', threadId: 't',
    message: '原任务', model: 'chosen', skills: [], selectedNodeIds: ['original'], assetFeedback: 'inspect',
    signal: controller.signal, onEvent: vi.fn(), onApproval: vi.fn(), onSteerReady: ready }
  const interrupt = () => ready.mock.calls.find(([, mode]) => mode === 'interrupt')![0]!
  return { input, controller, ready, interrupt }
}

describe('stop and send on a resumable native connection', () => {
  it('waits for shutdown, preserves the conversation and acknowledges the replacement only once submitted', async () => {
    const f = fixture()
    let close!: () => void, accept!: () => void
    const run = vi.fn(async (turn: NativeCanvasTurnInput) => {
      if (turn.message === '原任务') {
        turn.onEvent({ type: 'content-delta', delta: '原回复' })
        turn.onPromptSubmitted?.()
        await new Promise<void>(resolve => { close = resolve })
        turn.onEvent({ type: 'content-delta', delta: '迟到的旧内容' })
        turn.signal.throwIfAborted()
      }
      await new Promise<void>(resolve => { accept = resolve })
      turn.onPromptSubmitted?.()
      return { text: '新回复' }
    })
    const result = runInterruptibleTurn(run, f.input)
    const action = f.interrupt()
    const delivered = vi.fn()
    const sent = action('row', '显示原图').then(delivered)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0].signal.aborted).toBe(true)
    await expect(action('duplicate', '其他内容')).rejects.toThrow()
    close()
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    expect(delivered).not.toHaveBeenCalled()
    expect(run.mock.calls[1][0]).toMatchObject({ projectId: 'p', canvasId: 'c', threadId: 't',
      model: 'chosen', message: '显示原图', assetFeedback: 'inspect', selectedNodeIds: ['original'] })
    accept()
    await sent
    expect(delivered).toHaveBeenCalledOnce()
    expect(await result).toEqual({ text: '原回复新回复' })
    expect(f.input.onEvent).toHaveBeenCalledTimes(1)
  })

  it('retains the queued row when the provider cannot confirm the stop', async () => {
    const f = fixture()
    const run = vi.fn(async (turn: NativeCanvasTurnInput) => {
      turn.onPromptSubmitted?.()
      await new Promise<void>(resolve => turn.signal.addEventListener('abort', () => resolve(), { once: true }))
      throw new Error('原生停止未确认')
    })
    const result = runInterruptibleTurn(run, f.input)
    const sent = f.interrupt()('row', '补充')
    await Promise.all([expect(result).rejects.toThrow('未确认'), expect(sent).rejects.toThrow('未确认')])
    expect(run).toHaveBeenCalledOnce()
  })

  it('never substitutes a stop action on a connector with no verified restart or with one-off context', async () => {
    for (const options of [{ agent: 'qoder' as const }, { chatDraft: '原有草稿' }, { skills: [{ id: 'one', name: 'Skill', path: 'skill' }] }]) {
      const f = fixture()
      await runInterruptibleTurn(async turn => {
        turn.onPromptSubmitted?.()
        return { text: '完成' }
      }, { ...f.input, ...options })
      expect(f.ready).not.toHaveBeenCalled()
    }
  })
  it('disables arbitrary follow-ups in a scoped execution', async () => {
    const f = fixture()
    await runInterruptibleTurn(async turn => {
      expect(turn.onSteerReady).toBeUndefined()
      return { text: '完成' }
    }, { ...f.input, scope: 'drama' })
  })
  it('does not confirm an unsubmitted replacement just because the adapter returned', async () => {
    const f = fixture()
    const result = runInterruptibleTurn(async turn => {
      if (turn.message === '原任务') {
        turn.onPromptSubmitted?.()
        await new Promise<void>(resolve => turn.signal.addEventListener('abort', () => resolve(), { once: true }))
        turn.signal.throwIfAborted()
      }
      return { text: '' }
    }, f.input)
    const sent = f.interrupt()('row', '补充')
    await Promise.all([expect(result).rejects.toThrow('提交确认'), expect(sent).rejects.toThrow('提交确认')])
  })
  it('keeps native steering when the transport supports it', async () => {
    const f = fixture()
    const direct: NativeCanvasSteer = vi.fn()
    await runInterruptibleTurn(async turn => {
      turn.onSteerReady?.(direct)
      turn.onPromptSubmitted?.()
      return { text: '完成' }
    }, f.input)
    expect(f.ready.mock.calls).toEqual([[direct], [null]])
  })
})
