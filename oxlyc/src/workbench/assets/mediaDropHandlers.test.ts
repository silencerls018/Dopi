import type { DragEvent } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { WORKSPACE_FILE_DRAG_MIME } from '../explorer/workspaceFileDrag'
import { ASSET_LIBRARY_DRAG_MIME } from './assetLibraryDrag'
import { mediaDropHandlers } from './mediaDropHandlers'

function drag(types: string[], files: File[] = []) {
  return {
    currentTarget: { contains: vi.fn(() => true), toggleAttribute: vi.fn(), removeAttribute: vi.fn() },
    dataTransfer: { types, files, dropEffect: 'none' },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as DragEvent<HTMLElement>
}

describe('media drop surfaces', () => {
  it('claims a protected OS file before files are readable and receives the batch once', () => {
    const receive = vi.fn()
    const handlers = mediaDropHandlers(receive)
    const over = drag(['Files'])
    handlers.onDragOver(over)
    expect(over.preventDefault).toHaveBeenCalledOnce()
    expect(over.dataTransfer.dropEffect).toBe('copy')
    expect(over.currentTarget.toggleAttribute).toHaveBeenCalledWith('data-media-drag-over', true)
    const drop = drag(['Files'], [new File(['a'], 'a.mp3'), new File(['b'], 'b.png')])
    handlers.onDrop(drop)
    expect(drop.stopPropagation).toHaveBeenCalledOnce()
    expect(drop.currentTarget.removeAttribute).toHaveBeenCalledWith('data-media-drag-over')
    expect(receive).toHaveBeenCalledExactlyOnceWith(drop)
  })

  it.each([ASSET_LIBRARY_DRAG_MIME, WORKSPACE_FILE_DRAG_MIME])('only the canvas accepts %s references', mime => {
    const receive = vi.fn()
    const event = drag([mime, 'text/plain'])
    mediaDropHandlers(receive).onDrop(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(receive).not.toHaveBeenCalled()
    mediaDropHandlers(receive, { acceptReferences: true }).onDrop(event)
    expect(receive).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('ignores text, portal events and previously handled events, and rejects a busy upload', () => {
    const receive = vi.fn()
    const handlers = mediaDropHandlers(receive)
    const portal = drag(['Files'])
    vi.mocked(portal.currentTarget.contains).mockReturnValue(false)
    handlers.onDrop(portal)
    handlers.onDrop(drag(['text/plain']))
    handlers.onDrop({ ...drag(['Files']), defaultPrevented: true })
    const busy = mediaDropHandlers(receive, { disabled: true })
    const event = drag(['Files'])
    busy.onDragOver(event)
    expect(event.dataTransfer.dropEffect).toBe('none')
    busy.onDrop(event)
    expect(receive).not.toHaveBeenCalled()
  })
})
