import type React from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { toast } from '../../../../ui/toast'
import { assistantFileDropHandlers, createAssistantFileInbox } from './assistantFileDrop'

vi.mock('../../../../ui/toast', () => ({ toast: vi.fn() }))
beforeEach(() => { vi.clearAllMocks() })

const first = { name: '演员.png', type: 'image/png' } as File
const second = { name: '剧本.html', type: 'text/html' } as File

function drag(files: File[], types = ['Files']) {
  return {
    dataTransfer: { types, files }, defaultPrevented: false, currentTarget: {},
    preventDefault: vi.fn(), stopPropagation: vi.fn(),
  } as unknown as React.DragEvent<HTMLElement>
}

it('claims file drops, preserves their order after the OS clears DataTransfer and turns off the pet highlight', () => {
  const accept = vi.fn(), highlight = vi.fn()
  const events = assistantFileDropHandlers(accept, highlight)
  const hover = drag([])
  events.onDragOver(hover)
  expect(hover.preventDefault).toHaveBeenCalledOnce()
  expect(hover.dataTransfer.dropEffect).toBe('copy')
  expect(highlight).toHaveBeenCalledWith(true)

  const files = [first, second]
  const drop = drag(files)
  events.onDrop(drop)
  files.length = 0
  expect(drop.preventDefault).toHaveBeenCalledOnce()
  expect(drop.stopPropagation).toHaveBeenCalledOnce()
  expect(accept).toHaveBeenCalledWith([first, second], drop.currentTarget)
  expect(highlight).toHaveBeenLastCalledWith(false)
})

it('leaves internal drags and drops already handled by a nested composer alone', () => {
  const accept = vi.fn()
  const events = assistantFileDropHandlers(accept)
  for (const event of [drag([], ['text/plain']), { ...drag([first]), defaultPrevented: true }]) {
    events.onDragOver(event)
    events.onDrop(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
  }
  expect(accept).not.toHaveBeenCalled()
  expect(toast).not.toHaveBeenCalled()
})

it('reports an unreadable drop without dispatching an empty import', () => {
  const accept = vi.fn()
  assistantFileDropHandlers(accept).onDrop(drag([]))
  expect(accept).not.toHaveBeenCalled()
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('未读到文件'), 'warning')
})

it('delivers multiple cold-start drops once after hydration, including after reconnecting the chat', () => {
  const inbox = createAssistantFileInbox()
  const receive = vi.fn()
  inbox.put({ files: [first], roleId: 'native' })
  inbox.put({ files: [second], roleId: 'native', threadId: 'a' })
  expect(receive).not.toHaveBeenCalled()
  const disconnect = inbox.connect('native', 'a', receive)
  expect(receive.mock.calls).toEqual([[[first]], [[second]]])
  disconnect()
  inbox.connect('native', 'a', receive)
  expect(receive).toHaveBeenCalledTimes(2)
  inbox.put({ files: [first, second], roleId: 'native', threadId: 'a' })
  expect(receive).toHaveBeenLastCalledWith([first, second])
  expect(receive).toHaveBeenCalledTimes(3)
})

it('never reassigns files to a different scene, assistant or chat', () => {
  const a = createAssistantFileInbox(), b = createAssistantFileInbox()
  const receive = vi.fn()
  a.put({ files: [first], roleId: 'hermes', threadId: 'old' })
  b.connect('hermes', 'old', receive)
  a.connect('hermes', 'new', receive)
  a.put({ files: [second], roleId: 'native', threadId: 'new' })
  a.connect('hermes', 'old', receive)
  expect(receive).not.toHaveBeenCalled()
  expect(toast).toHaveBeenCalledTimes(2)
})
