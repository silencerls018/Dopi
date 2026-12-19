import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const io = require('node:fs/promises')
const { createFileActions, transferAudioFiles } = require('../resources/music-workbench/local-player/file-actions')
const read = file => fs.readFileSync(file, 'utf8')

describe('local player file menu', () => {
  let root, dest, first, second, target, other, player, dialog, shell, clipboard, act
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-file-actions-'))
    dest = path.join(root, '副本')
    fs.mkdirSync(dest)
    first = path.join(root, '音频 A.WAV')
    second = path.join(root, '音频 B.mp3')
    target = path.join(dest, path.basename(first))
    other = path.join(dest, path.basename(second))
    fs.writeFileSync(first, 'song A')
    fs.writeFileSync(second, 'song B')
    player = { isDestroyed: vi.fn(() => false) }
    dialog = {
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [dest] })),
      showMessageBox: vi.fn(async () => ({ response: 0 })),
    }
    shell = { trashItem: vi.fn(async () => {}) }
    clipboard = { writeText: vi.fn() }
    act = createFileActions({ player, dialog, shell, clipboard })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('shows a count and names, cancels by default and respects window closure', async () => {
    expect(await act('trash', [first, second, first])).toEqual({ ok: false, cancelled: true })
    expect(dialog.showMessageBox).toHaveBeenCalledWith(player, expect.objectContaining({
      defaultId: 0, cancelId: 0, buttons: ['取消', '移到回收站'],
      message: expect.stringContaining('2 个'), detail: expect.stringContaining('音频 A.WAV\n音频 B.mp3'),
    }))
    player.isDestroyed.mockReturnValue(true)
    dialog.showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect(await act('trash', [first])).toMatchObject({ cancelled: true })
    expect(shell.trashItem).not.toHaveBeenCalled()
  })

  it('only uses the recycle bin, reports partial results and keeps internal errors private', async () => {
    const unlink = vi.spyOn(io, 'unlink')
    dialog.showMessageBox.mockResolvedValueOnce({ response: 1 })
    shell.trashItem.mockRejectedValueOnce(new Error('internal ' + first))
    const result = await act('trash', [first, second], { language: 'en' })
    expect(result).toMatchObject({ ok: false, changed: [{ from: second }], error: expect.stringContaining('Trash') })
    expect(result.error).not.toContain(first)
    expect(shell.trashItem.mock.calls).toEqual([[first], [second]])
    expect(unlink).not.toHaveBeenCalled()
    expect(read(first)).toBe('song A')
  })

  it('rechecks file identity after confirmation and before every operation', async () => {
    dialog.showMessageBox.mockImplementationOnce(async () => {
      fs.renameSync(first, target)
      fs.writeFileSync(first, 'swap A')
      return { response: 1 }
    })
    expect(await act('trash', [first])).toMatchObject({ ok: false, changed: [] })
    expect(shell.trashItem).not.toHaveBeenCalled()
    dialog.showOpenDialog.mockImplementationOnce(async () => {
      fs.writeFileSync(second, 'modified B')
      return { canceled: false, filePaths: [dest] }
    })
    expect(await act('move-to', [second])).toMatchObject({ ok: false, changed: [] })
    expect(read(second)).toBe('modified B')
    expect(fs.existsSync(other)).toBe(false)
  })

  it('rejects paths, devices, invalid names and overwrites while preserving the original extension', async () => {
    for (const name of ['', ' ', 'CON', 'com1.x', 'nul', '../逃逸', '..\\逃逸', '新:名称', 'bad\nname', 'end.', 'name ', 'a'.repeat(256)]) {
      expect(await act('rename', [first], { name })).toMatchObject({ ok: false })
    }
    const renamed = path.join(root, '第一版.WAV')
    fs.writeFileSync(renamed, 'other')
    expect(await act('rename', [first], { name: '第一版' })).toMatchObject({ ok: false, error: expect.stringContaining('未覆盖') })
    expect(read(renamed)).toBe('other')
    expect(read(first)).toBe('song A')
    expect(await act('rename', [first], { name: '音频 A' })).toEqual({ ok: true, changed: [] })
    const final = path.join(root, '雨夜 v1.2.WAV')
    expect(await act('rename', [first], { name: '雨夜 v1.2' })).toEqual({ ok: true, changed: [{ from: first, to: final }] })
    expect(read(final)).toBe('song A')
    expect(fs.existsSync(first)).toBe(false)
  })

  it('supports folder selection, cancellation, non-overwriting copy and partial move', async () => {
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await act('move-to', [first])).toEqual({ ok: false, cancelled: true })
    expect(await act('copy-to', [first])).toEqual({ ok: true, changed: [{ from: first, to: target }] })
    expect(read(first)).toBe('song A')
    expect(read(target)).toBe('song A')
    fs.writeFileSync(target, 'do not replace')
    expect(await transferAudioFiles([first], dest, false, 'en')).toMatchObject({ ok: false, error: expect.stringContaining('exists') })
    expect(await act('move-to', [first, second])).toMatchObject({ ok: false, changed: [{ from: second, to: other }] })
    expect(read(target)).toBe('do not replace')
    expect(read(first)).toBe('song A')
    expect(read(other)).toBe('song B')
    expect(fs.existsSync(second)).toBe(false)
  })

  it('verifies cross-device copies before removing any source, even for same-length data', async () => {
    vi.spyOn(io, 'link').mockRejectedValue(Object.assign(new Error('cross-device'), { code: 'EXDEV' }))
    vi.spyOn(io, 'copyFile').mockImplementationOnce(async (_file, to) => { fs.writeFileSync(to, 'bad! A') })
    const result = await transferAudioFiles([first, second], dest, true, 'en')
    expect(result).toMatchObject({ ok: false, changed: [{ from: second, to: other }], error: expect.stringContaining('incomplete') })
    expect(read(first)).toBe('song A')
    expect(read(other)).toBe('song B')
    expect(fs.existsSync(second)).toBe(false)
  })

  it('keeps cut files in place on cancellation or replacement during confirmation', async () => {
    const cancel = await transferAudioFiles([first], dest, true, 'en', async () => false)
    expect(cancel.cancelled).toBe(true)
    expect(read(first)).toBe('song A')
    const replaced = await transferAudioFiles([first], dest, true, 'en', async () => {
      fs.renameSync(first, first + '.bak')
      fs.writeFileSync(first, 'replacement')
      return true
    })
    expect(replaced.ok).toBe(false)
    expect(fs.existsSync(target)).toBe(false)
    expect(read(first)).toBe('replacement')
    expect(read(first + '.bak')).toBe('song A')
  })

  it('keeps a locked source usable, without leaving a duplicate hard link', async () => {
    vi.spyOn(io, 'unlink').mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EBUSY' }))
    expect(await act('move-to', [first])).toMatchObject({ ok: false, changed: [] })
    expect(fs.existsSync(target)).toBe(false)
    expect(read(first)).toBe('song A')
    expect(await act('move-to', [first])).toMatchObject({ ok: true, changed: [{ from: first, to: target }] })
  })

  it('copies names, paths and read-only property details as plain text on request', async () => {
    await act('copy-path', [first, second])
    await act('copy-name', [first, second])
    expect(clipboard.writeText.mock.calls[0][0].split(/\r?\n/)).toEqual([first, second])
    expect(clipboard.writeText.mock.calls[1][0].split(/\r?\n/)).toEqual(['音频 A.WAV', '音频 B.mp3'])
    await act('properties', [first])
    expect(clipboard.writeText).toHaveBeenCalledTimes(2)
    dialog.showMessageBox.mockResolvedValueOnce({ response: 1 })
    await act('properties', [first], { language: 'en' })
    const detail = dialog.showMessageBox.mock.calls[1][1].detail
    expect(detail).toContain(first)
    expect(detail).toContain('6 bytes')
    expect(detail).toContain('Modified')
    expect(clipboard.writeText).toHaveBeenLastCalledWith(detail)
    expect(read(first)).toBe('song A')
  })

  it('refuses missing files, non-audio paths, directory links and aliased files before prompting', async () => {
    const text = path.join(root, 'skip.txt')
    const empty = path.join(root, 'empty.wav')
    const junction = path.join(root, 'alias')
    fs.writeFileSync(text, 'skip')
    fs.writeFileSync(empty, '')
    fs.symlinkSync(dest, junction, 'junction')
    expect(await transferAudioFiles([first], junction, true)).toMatchObject({ ok: false })
    fs.writeFileSync(other, 'alias')
    expect(await act('trash', [path.join(junction, path.basename(other))])).toMatchObject({ ok: false })
    fs.unlinkSync(other)
    fs.linkSync(first, target)
    for (const paths of [[], [text], [empty], [first], [other], [dest], ['relative.wav'], ['https://test.invalid/music.mp3'], [second, text]]) {
      expect(await act('trash', paths)).toMatchObject({ ok: false })
    }
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
    expect(shell.trashItem).not.toHaveBeenCalled()
  })
})
