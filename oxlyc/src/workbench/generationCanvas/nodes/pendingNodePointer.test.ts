import { afterEach, expect, it, vi } from 'vitest'
import { watchPendingNodePointer } from './pendingNodePointer'
afterEach(() => vi.unstubAllGlobals())

it('receives a fast first move outside the node, ignores other pointers and cleans up', () => {
  const win = new EventTarget()
  class FakeNode { contains(target: unknown) { return target === this } }
  vi.stubGlobal('window', win)
  vi.stubGlobal('Node', FakeNode)
  const origin = new FakeNode()
  const move = vi.fn(), up = vi.fn()
  const cancel = vi.fn()
  const stop = watchPendingNodePointer(origin as unknown as HTMLDivElement, 7, move, up, cancel)
  const send = (type: string, target: unknown, pointerId = 7) => {
    const event = new Event(type)
    Object.defineProperties(event, { target: { value: target }, pointerId: { value: pointerId },
      clientX: { value: 1000 }, clientY: { value: 800 }, buttons: { value: 1 } })
    win.dispatchEvent(event)
  }
  send('pointermove', origin) // The existing React handler owns in-node events.
  send('pointermove', new FakeNode(), 8)
  expect(move).not.toHaveBeenCalled()
  send('pointermove', new FakeNode())
  expect(move).toHaveBeenCalledOnce()
  expect(move.mock.calls[0][0]).toMatchObject({ currentTarget: origin, clientX: 1000, clientY: 800 })
  send('pointerup', new FakeNode())
  expect(up).toHaveBeenCalledOnce()
  send('pointercancel', origin, 8)
  send('lostpointercapture', new FakeNode())
  expect(cancel).not.toHaveBeenCalled()
  send('pointercancel', origin)
  send('pointercancel', new FakeNode())
  send('lostpointercapture', origin)
  win.dispatchEvent(new Event('blur'))
  win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  expect(cancel).toHaveBeenCalledTimes(5)
  expect(up).toHaveBeenCalledOnce()
  stop()
  send('pointermove', new FakeNode())
  send('pointercancel', origin)
  send('lostpointercapture', origin)
  win.dispatchEvent(new Event('blur'))
  win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  expect(cancel).toHaveBeenCalledTimes(5)
  expect(move).toHaveBeenCalledOnce()
})
