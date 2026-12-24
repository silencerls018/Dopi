import { describe, expect, it, vi } from 'vitest'
import { directModels, defaultWriterScope, readWriterSource, runScriptText, runWriterTask } from './writerTask'
import type { TaskResultDto } from '../../api/taskApi'

const model = { vendorKey: 'provider', modelKey: 'text', label: 'Text', available: true }
const scene = { id: 'scene-1', code: '1-1', heading: '1-1 机库', title: '1-1 机库', startLine: 0, endLine: 1 }
const params = () => ({
  projectId: 'film', original: '他停了下来。', model, mode: 'polish' as const,
  note: '保留停顿', signal: new AbortController().signal, onDelta: vi.fn(),
})
const result: TaskResultDto = {
  id: 'example', kind: 'chat', status: 'succeeded', assets: [],
  raw: { choices: [{ message: { content: '他停了一下。' } }] },
}

describe('direct screenplay editor', () => {
  it('does not read the manuscript without an explicit reference', () => {
    const script = vi.fn(() => '1-1 机库\n他停了下来。\n1-2 塔台\n到此为止。')
    expect(defaultWriterScope('', null)).toBe('none')
    expect(defaultWriterScope('他', scene)).toBe('selection')
    expect(defaultWriterScope('', scene)).toBe('scene')
    expect(readWriterSource('none', '', null, script)).toBe('')
    expect(readWriterSource('selection', '他', scene, script)).toBe('他')
    expect(readWriterSource('scene', '', null, script)).toBe('')
    expect(script).not.toHaveBeenCalled()
    expect(readWriterSource('scene', '', scene, script)).toBe('1-1 机库\n他停了下来。')
    expect(readWriterSource('full', '', null, script)).toContain('1-2 塔台')
  })
  it('does not silently choose another account when no API is available or a bridge was selected', async () => {
    const bridge = { ...model, vendorKey: 'codex-agent' }
    expect(directModels(null)).toEqual({ models: [], preferred: '' })
    expect(directModels({ choices: [model, bridge, { ...model, available: false }], selected: bridge, effective: bridge }))
      .toEqual({ models: [model], preferred: '' })
    const run = vi.fn(async () => result)
    await runWriterTask({ ...params(), model: bridge }, run)
    await runWriterTask({ ...params(), original: '' }, run)
    await runWriterTask({ ...params(), model: { ...model, available: false } }, run)
    expect(run).not.toHaveBeenCalled()
  })
  it('sends exactly one request for a single passage with the selected vendor and model', async () => {
    const input = params()
    const run = vi.fn(async () => result)
    expect(await runWriterTask(input, run)).toBe('他停了一下。')
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith(model.vendorKey, {
      kind: 'chat', prompt: expect.stringMatching(/保留停顿[\s\S]*他停了下来。$/u),
      extras: { projectId: 'film', modelKey: 'text', textTaskPurpose: 'script-edit' },
    }, { signal: input.signal, onDelta: input.onDelta })
  })
  it('does not offer partial output for adoption after a failure or cancellation', async () => {
    const abort = new AbortController()
    expect(await runWriterTask(params(), async () => ({ ...result, status: 'running' }))).toBe('')
    await expect(runWriterTask({ ...params(), signal: abort.signal }, async () => {
      abort.abort()
      return result
    })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runWriterTask(params(), async () => ({ ...result, status: 'failed', error: 'offline' }))).rejects.toThrow('offline')
  })
  it('sends plain analysis requests without a rewrite instruction, and ignores a truncated terminal frame', async () => {
    const run = vi.fn(async () => result)
    const task = { projectId: 'film', model, prompt: '请分析本段', signal: new AbortController().signal }
    expect(await runScriptText(task, run)).toBe('他停了一下。')
    expect(run).toHaveBeenCalledWith('provider', expect.objectContaining({ prompt: task.prompt }), expect.anything())
    const partial = { choices: [{ message: { content: '他停' }, finish_reason: 'length' }] }
    expect(await runScriptText(task, async () => ({ ...result, raw: partial }))).toBe('')
    expect(await runScriptText(task, async () => ({ ...result, raw: null }))).toBe('')
  })
})
