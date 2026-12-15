import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { createLibrary, audioExtensions, isAudio } = require('../resources/music-workbench/local-player/library')
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path

function sample() {
  const buffer = Buffer.alloc(44 + 16000 * 2)
  buffer.write('RIFF')
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(buffer.length - 44, 40)
  for (let i = 8000; i < 16000; i++) buffer.writeInt16LE(Math.round(16384 * Math.sin(i * Math.PI / 4)), 44 + i * 2)
  return buffer
}

describe('standalone player local library', () => {
  let root, library, original
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-library-'))
    original = path.join(root, '声音 10 #&.WAV')
    fs.writeFileSync(original, sample())
    library = createLibrary({ music: root, desktop: root, temp: root })
  })
  afterEach(async () => {
    await library.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('lists folders non-recursively and sorts all audio files naturally, without limiting the collection to 200', async () => {
    fs.mkdirSync(path.join(root, '音效'))
    fs.writeFileSync(path.join(root, '音效', 'nested.mp3'), 'nested')
    fs.writeFileSync(path.join(root, 'skip.js'), 'ignored')
    for (let i = 201; i >= 1; i--) fs.writeFileSync(path.join(root, '声音 ' + i + '.mp3'), 'fixture')
    expect((await library.roots()).filter(item => item.path === root)).toEqual([{ name: 'Music', path: root }])
    const result = await library.list(root)
    expect(result.parent).toBe(path.dirname(root))
    expect(result.folders).toEqual([{ name: '音效', path: path.join(root, '音效') }])
    expect(result.files).toHaveLength(202)
    expect(result.files[1].name).toBe('声音 2.mp3')
    expect(result.files.find(entry => entry.path === original)).toMatchObject({
      size: sample().length, mtime: fs.statSync(original).mtimeMs, ext: 'wav',
    })
    expect(audioExtensions).toEqual(expect.arrayContaining(['mp3', 'flac', 'wav', 'ogg', 'aiff', 'wma']))
    expect(isAudio('name.OGG')).toBe(true)
    expect(isAudio('name.ogg.exe')).toBe(false)
  })

  it('uses native URLs directly and obtains accurate tags, duration and mono peaks with bundled tools', async () => {
    const file = path.join(root, '配乐.flac')
    execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-i', original, '-metadata', 'title=雨夜',
      '-metadata', 'artist=乐手', '-metadata', 'album=夜行', file], { windowsHide: true })
    expect(await library.media(original)).toEqual({ path: original, url: pathToFileURL(original).href })
    const one = library.metadata(file)
    expect(library.metadata(file)).toBe(one)
    expect(await one).toMatchObject({ title: '雨夜', artist: '乐手', album: '夜行', duration: 2, sampleRate: 8000, channels: 1 })
    const result = await library.analyze(file)
    expect(result.duration).toBe(2)
    expect(result.bitrate).toBeGreaterThan(0)
    expect(result.peaks.length).toBeGreaterThan(3000)
    expect(result.peaks.length).toBeLessThanOrEqual(8192)
    expect(Math.max(...result.peaks.slice(0, result.peaks.length / 2))).toBe(0)
    expect(Math.max(...result.peaks)).toBeCloseTo(0.5)
    expect(fs.readdirSync(root)).toHaveLength(2)
  })

  it('converts non-native formats on demand, reclaims old conversions and never alters the source or other temporary files', async () => {
    const file = path.join(root, '另一首.aiff')
    execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-i', original, file], { windowsHide: true })
    const before = fs.readFileSync(file)
    const media = await library.media(file)
    const converted = fileURLToPath(media.url)
    expect(media.path).toBe(file)
    expect(path.extname(converted)).toBe('.flac')
    expect(await library.metadata(converted)).toMatchObject({ sampleRate: 8000, channels: 1, duration: 2 })
    await library.media(original)
    expect(fs.existsSync(converted)).toBe(false)
    const forced = fileURLToPath((await library.media(original, true)).url)
    expect(fs.existsSync(forced)).toBe(true)
    const unrelated = path.join(path.dirname(forced), 'unrelated.txt')
    fs.writeFileSync(unrelated, 'keep')
    await library.dispose()
    expect(fs.existsSync(forced)).toBe(false)
    expect(fs.readFileSync(unrelated, 'utf8')).toBe('keep')
    expect(fs.readFileSync(original)).toEqual(sample())
    expect(fs.readFileSync(file)).toEqual(before)
  })

  it('cancels superseded analyses and leaves no scratch directory after closing amid a conversion', async () => {
    const first = library.analyze(original)
    const latest = library.analyze(original)
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect((await latest).duration).toBe(2)
    const conversion = library.media(original, true)
    const cancelled = expect(conversion).rejects.toMatchObject({ name: 'AbortError' })
    await library.dispose()
    await cancelled
    expect(fs.readdirSync(root)).toEqual([path.basename(original)])
  })

  it('rejects URLs, UNC shares, unsupported paths and disguised playlist inputs', async () => {
    for (const bad of ['https://example.invalid/a.wav', '\\\\server\\share\\file.mp3', 'relative.flac', path.join(root, 'script.js'), root]) {
      await expect(library.media(bad)).rejects.toThrow(/INVALID_/)
      await expect(library.analyze(bad)).rejects.toThrow(/INVALID_/)
    }
    const invalid = path.join(root, 'invalid.aiff')
    fs.writeFileSync(invalid, 'ffconcat version 1.0\nfile ' + JSON.stringify(original))
    await expect(library.media(invalid)).rejects.toThrow('DECODE_FAILED')
    await expect(library.metadata(invalid)).rejects.toThrow('DECODE_FAILED')
    await library.dispose()
    expect(fs.readdirSync(root)).toHaveLength(2)
  })
})
