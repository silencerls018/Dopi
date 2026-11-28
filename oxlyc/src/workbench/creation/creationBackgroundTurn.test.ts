import { afterEach, expect, it, vi } from 'vitest'
import { setDesktopActiveProjectId } from '../../desktop/activeProject'
import { beginCreationProjectSwitch, createTurnStreamBuffer, waitForCreationProject } from './creationBackgroundTurn'

afterEach(() => vi.useRealTimers())

it('keeps stream buffers independent and cancels stale deltas before completion', async () => {
  vi.useFakeTimers()
  const a = createTurnStreamBuffer(), b = createTurnStreamBuffer()
  const writeA = vi.fn(), writeB = vi.fn()
  a.push(writeA); b.push(writeB); a.cancel()
  await vi.advanceTimersByTimeAsync(40)
  expect(writeA).not.toHaveBeenCalled()
  expect(writeB).toHaveBeenCalledOnce()
})

it('waits for the original project and hydration to finish before allowing UI mutations', async () => {
  vi.useFakeTimers()
  setDesktopActiveProjectId('B')
  const apply = vi.fn()
  const pending = waitForCreationProject('A', () => true).then(apply)
  const end = beginCreationProjectSwitch()
  setDesktopActiveProjectId('A')
  await vi.advanceTimersByTimeAsync(500)
  expect(apply).not.toHaveBeenCalled()
  end()
  await vi.advanceTimersByTimeAsync(250)
  await pending
  expect(apply).toHaveBeenCalledOnce()
})
