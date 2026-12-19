import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'

const { createFileClipboard } = createRequire(import.meta.url)('../resources/music-workbench/local-player/file-clipboard')
const files = [path.resolve('Music', "曲目 #1 & $(@) '.mp3"), path.resolve('Music', '音色.wav')]
const empty = { paths: [], cut: false }

function fakeClipboard() {
  const data = new Map()
  return {
    readBuffer: vi.fn(format => data.get(format) || Buffer.alloc(0)),
    writeBuffer: vi.fn((format, bytes) => { data.clear(); data.set(format, bytes) }),
    clear: vi.fn(() => data.clear()),
  }
}

function windows(answer) {
  const requests = []
  const run = vi.fn((_exe, _args, _options, done) => {
    const stdin = new PassThrough()
    stdin.on('data', data => {
      const request = JSON.parse(data)
      requests.push(request)
      setImmediate(() => done(null, JSON.stringify(answer(request))))
    })
    return { stdin }
  })
  return { run, requests, player: createFileClipboard(fakeClipboard(), { platform: 'win32', run }) }
}

describe('local player file clipboard', () => {
  it('uses a fixed, hidden STA command with no filenames in its arguments and orders rapid copy/paste', async () => {
    let item
    const { player, run, requests } = windows(request => {
      if (request.action === 'write') { item = request; return true }
      return item
    })
    expect(run).not.toHaveBeenCalled()
    const copied = player.write(files, true)
    const pasted = player.read()
    await expect(copied).resolves.toBe(true)
    await expect(pasted).resolves.toEqual({ paths: files, cut: true })
    await player.clearCut(files)
    expect(requests).toEqual([{ action: 'write', paths: files, cut: true }, { action: 'read' }, { action: 'clear', paths: files }])
    const [exe, args, opts] = run.mock.calls[0]
    expect(exe).toMatch(/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i)
    expect(opts).toMatchObject({ windowsHide: true, timeout: expect.any(Number), maxBuffer: expect.any(Number) })
    expect(args).toEqual(expect.arrayContaining(['-NoProfile', '-NonInteractive', '-STA']))
    expect(args.join(' ')).not.toMatch(/ExecutionPolicy|Invoke-Expression|曲目|音色/i)
    expect(args.at(-1)).toContain('SetFileDropList')
    expect(args.at(-1)).toContain('Preferred DropEffect')
    for (const call of run.mock.calls) expect(call[1]).toEqual(args)
  })

  it('rejects invalid and mixed lists instead of moving just part of a selection', async () => {
    for (const bad of ['relative.mp3', '\\\\server\\a.wav', 'file:///tmp/song.mp3', path.resolve('test.exe'), null]) {
      const { player, run } = windows(() => ({ paths: [files[0], bad], cut: true }))
      await expect(player.write([files[0], bad], false)).rejects.toThrow('INVALID_AUDIO')
      expect(run).not.toHaveBeenCalled()
      expect(await player.read()).toEqual(empty)
    }
  })

  it('keeps unsupported transfers private and drops the fallback when the user copies elsewhere', async () => {
    const clipboard = fakeClipboard()
    const run = vi.fn(() => { throw new Error('ENOENT') })
    const player = createFileClipboard(clipboard, { platform: 'win32', run })
    expect(await player.write(files, true)).toBe(false)
    expect(clipboard.readBuffer).not.toHaveBeenCalled()
    expect(clipboard.writeBuffer.mock.calls[0][1].toString()).not.toMatch(/Music|曲目|音色/)
    expect(await player.read()).toEqual({ paths: files, cut: true })
    clipboard.writeBuffer('text/plain', Buffer.from('new text'))
    expect(await player.read()).toEqual(empty)
    expect(clipboard.clear).not.toHaveBeenCalled()
  })

  it('supports a purely internal clipboard when external APIs are blocked', async () => {
    const player = createFileClipboard(null, { platform: 'linux' })
    expect(await player.write(files, true)).toBe(false)
    await player.clearCut([files[0]])
    expect(await player.read()).toEqual({ paths: files, cut: true })
    await player.clearCut(files)
    expect(await player.read()).toEqual(empty)
  })

  it('round-trips local URIs and clears only the matching GNOME cut', async () => {
    const clipboard = fakeClipboard()
    const player = createFileClipboard(clipboard, { platform: 'linux' })
    expect(await player.write(files, false)).toBe(true)
    expect(clipboard.readBuffer('text/uri-list').toString()).toBe(files.map(file => pathToFileURL(file).href).join('\r\n'))
    await player.clearCut(files)
    expect(await player.read()).toEqual({ paths: files, cut: false })
    expect(await player.write(files, true)).toBe(true)
    await player.clearCut([files[0]])
    expect(await player.read()).toEqual({ paths: files, cut: true })
    await player.clearCut(files)
    expect(await player.read()).toEqual(empty)
    expect(clipboard.clear).toHaveBeenCalledTimes(1)
    for (const url of ['https://example.com/a.wav', 'file://server/audio.wav', 'file:///%00x.mp3', 'not a URI']) {
      clipboard.writeBuffer('text/uri-list', Buffer.from(url))
      expect(await player.read()).toEqual(empty)
    }
  })

  it('uses public.file-url for one Mac copy and reports multi-item and cut fallback explicitly', async () => {
    const clipboard = fakeClipboard()
    const player = createFileClipboard(clipboard, { platform: 'darwin' })
    expect(await player.write([files[0]], false)).toBe(true)
    expect(clipboard.readBuffer('public.file-url').toString()).toBe(pathToFileURL(files[0]).href)
    expect(await player.read()).toEqual({ paths: [files[0]], cut: false })
    expect(await player.write(files, false)).toBe(false)
    expect(await player.read()).toEqual({ paths: files, cut: false })
    expect(await player.write([files[1]], true)).toBe(false)
    expect(await player.read()).toEqual({ paths: [files[1]], cut: true })
  })
})
