import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextToClipboard } from './copyTextToClipboard'

afterEach(() => vi.unstubAllGlobals())

const prompt = '“人物”\n\nA worn strap.  \nNegative prompt: noise'

function popup(writeText?: (value: string) => Promise<void>) {
  const setData = vi.fn()
  const target = new EventTarget()
  const copy = () => {
    const event = Object.assign(new Event('copy', { cancelable: true }), { clipboardData: { setData } })
    return !target.dispatchEvent(event)
  }
  const execCommand = vi.fn(copy)
  const doc = Object.assign(target, {
    defaultView: { navigator: { clipboard: writeText && { writeText } } },
    execCommand,
  }) as unknown as Document
  return { doc, copy, execCommand, setData }
}

describe('copyTextToClipboard', () => {
  it('writes exactly once from the window that owns the button, not the React host', async () => {
    const host = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText: host } })
    const write = vi.fn().mockResolvedValue(undefined)
    const { doc, execCommand } = popup(write)
    await expect(copyTextToClipboard(prompt, doc)).resolves.toBe(true)
    expect(write).toHaveBeenCalledExactlyOnceWith(prompt)
    expect(host).not.toHaveBeenCalled()
    expect(execCommand).not.toHaveBeenCalled()
  })

  it.each(['denied', 'missing'])('uses the same document when the API is %s and leaves future copies intact', async state => {
    const { doc, execCommand, setData, copy } = popup(state === 'denied' ? vi.fn().mockRejectedValue(new Error('denied')) : undefined)
    await expect(copyTextToClipboard(prompt, doc)).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy')
    expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', prompt)
    expect(copy()).toBe(false)
    expect(setData).toHaveBeenCalledTimes(1)
  })

  it('reports failure if the command throws or never dispatches the copy event', async () => {
    const { doc, execCommand, copy, setData } = popup()
    execCommand.mockImplementationOnce(() => { throw new Error('unavailable') }).mockReturnValueOnce(true)
    await expect(copyTextToClipboard(prompt, doc)).resolves.toBe(false)
    await expect(copyTextToClipboard(prompt, doc)).resolves.toBe(false)
    expect(copy()).toBe(false)
    expect(setData).not.toHaveBeenCalled()
  })
})
