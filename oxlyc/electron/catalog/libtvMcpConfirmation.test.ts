import { beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmLibtvMcpToolCall } from './libtvMcpConfirmation'

const mocks = vi.hoisted(() => ({ tools: vi.fn(), dialog: vi.fn() }))
vi.mock('./libtvMcpAuth', () => ({ getLibtvMcpTools: mocks.tools }))
vi.mock('electron', () => ({ dialog: { showMessageBox: mocks.dialog } }))
beforeEach(() => {
  vi.resetAllMocks()
  mocks.tools.mockResolvedValue([
    { name: 'read', annotations: { readOnlyHint: true } },
    { name: 'generate', annotations: { readOnlyHint: false } },
    { name: 'unknown-effect' },
  ])
})
describe('LibTV remote operation confirmation', () => {
  it('allows actual read-only tools without a dialog, rejects nonexistent names', async () => {
    const signal = new AbortController().signal
    expect(await confirmLibtvMcpToolCall('read', {}, signal)).toBe(true)
    expect(await confirmLibtvMcpToolCall('hallucinated', {}, signal)).toBe(false)
    expect(mocks.dialog).not.toHaveBeenCalled()
  })
  it.each(['generate', 'unknown-effect'])('requires a human decision for %s', async name => {
    const signal = new AbortController().signal
    mocks.dialog.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 })
    expect(await confirmLibtvMcpToolCall(name, { prompt: 'review this request' }, signal)).toBe(false)
    expect(await confirmLibtvMcpToolCall(name, { prompt: 'review this request' }, signal)).toBe(true)
    expect(mocks.dialog.mock.calls[0][0]).toMatchObject({ defaultId: 0, cancelId: 0 })
    expect(mocks.dialog.mock.calls[0][0].detail).toContain('review this request')
  })
  it('does not execute after the caller has disconnected', async () => {
    const controller = new AbortController()
    mocks.dialog.mockImplementation(async () => { controller.abort(); return { response: 1 } })
    expect(await confirmLibtvMcpToolCall('generate', {}, controller.signal)).toBe(false)
  })
})
