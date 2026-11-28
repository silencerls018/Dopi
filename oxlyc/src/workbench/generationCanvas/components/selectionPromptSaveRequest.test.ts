import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  requestSelectionPromptSave,
  SELECTION_PROMPT_SAVE_REQUEST_EVENT,
} from './selectionPromptSaveRequest'

describe('requestSelectionPromptSave', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('dispatches the selected text and its source node', () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })

    requestSelectionPromptSave({ nodeId: 'video-1', text: '保留这段提示词' })

    const event = dispatchEvent.mock.calls[0]?.[0] as CustomEvent
    expect(event.type).toBe(SELECTION_PROMPT_SAVE_REQUEST_EVENT)
    expect(event.detail).toEqual({ nodeId: 'video-1', text: '保留这段提示词' })
  })
})

