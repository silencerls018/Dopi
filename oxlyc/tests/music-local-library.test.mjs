import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { createLibrary, audioExtensions, isAudio } = require('../resources/music-workbench/local-player/library')
const io = require('node:fs/promises')
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path

function sample(gains = [1]) {
  const frameSize = gains.length * 2
  const buffer = Buffer.alloc(44 + 16000 * frameSize)
  buffer.write('RIFF')
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(gains.length, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(8000 * frameSize, 28)
  buffer.writeUInt16LE(frameSize, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(buffer.length - 44, 40)
  for (let i = 8000; i < 16000; i++) {
    const tone = Math.round(16384 * Math.sin(i * Math.PI / 4))
    gains.forEach((gain, index) => buffer.writeInt16LE(tone * gain, 44 + i * frameSize + index * 2))
  }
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
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await library.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('expands one folder level in natural order without probing audio, and detects leaf folders', async () => {
    for (const name of ['.skip','Clip 10','Clip 2','声音 & # 1']) fs.mkdirSync(path.join(root,name))
    fs.mkdirSync(path.join(root,'Clip 10','nested'))
    fs.writeFileSync(path.join(root,'Clip 2','inside.mp3'),'no analysis')
    const stat = vi.spyOn(io,'stat'), lstat = vi.spyOn(io,'lstat')
    const branches = await library.branches(root)
    expect(branches.map(item => item.name).filter(name => name.startsWith('Clip'))).toEqual(['Clip 2','Clip 10'])
    expect(Object.fromEntries(branches.map(item => [item.name,item.hasChildren])))
      .toEqual({'Clip 2':false,'Clip 10':true,'声音 & # 1':false})
    expect((await library.branches(root,true)).map(item => item.name)).toContain('.skip')
    expect([...stat.mock.calls,...lstat.mock.calls].map(args => args[0]).filter(isAudio)).toEqual([])
    await expect(library.branches(original)).rejects.toThrow('INVALID_DIRECTORY')
    await expect(library.branches('relative')).rejects.toThrow('INVALID_PATH')
  })

  it('reports an inaccessible nested folder as a partial result and does not follow junctions', async () => {
    const denied = path.join(root,'denied'), good = path.join(root,'good')
    const link = path.join(root,'alias')
    fs.mkdirSync(denied)
    fs.mkdirSync(good)
    fs.writeFileSync(path.join(denied,'denied.wav'),'blocked')
    fs.writeFileSync(path.join(good,path.basename(original)),'another file with the same name')
    fs.symlinkSync(good,link,'junction')
    const originalStat = io.lstat
    vi.spyOn(io,'lstat').mockImplementation((file,...args) => file === denied
      ? Promise.reject(Object.assign(new Error('permission denied'), {code:'EACCES'}))
      : originalStat(file,...args))
    const result = await library.list(root,{recursive:true})
    expect(result).toMatchObject({recursive:true,partial:true})
    expect(result.files.map(item => item.relativePath).sort()).toEqual([path.basename(original),path.join('good',path.basename(original))].sort())
    expect((await library.branches(root,true)).map(item => item.name)).not.toContain('alias')
    await expect(library.list(link,{recursive:true})).rejects.toThrow('INVALID_DIRECTORY')
    await expect(library.branches(link)).rejects.toThrow('INVALID_DIRECTORY')
    await expect(library.list(denied,{recursive:true})).rejects.toMatchObject({code:'EACCES'})
  })

  it('includes hidden subfolders only on request and does not lose nested paths with repeated names', async () => {
    for (const name of ['rec 2','rec 10','.private']) {
      fs.mkdirSync(path.join(root,name,'sub'),{recursive:true})
      fs.writeFileSync(path.join(root,name,'sub','track.mp3'),'test')
    }
    const result = await library.list(root,{ recursive:true })
    expect(result.partial).toBe(false)
    expect(result.files.filter(item => item.name === 'track.mp3').map(item => item.relativePath))
      .toEqual(['rec 2','rec 10'].map(name => path.join(name,'sub','track.mp3')))
    expect((await library.list(root,{recursive:true,showHidden:true})).files).toHaveLength(4)
    expect((await library.list(root)).files.map(item => item.path)).toEqual([original])
  })

  it('cancels explicit and superseded recursive scans but allows independent branch expansion', async () => {
    const first = library.list(root,{recursive:true})
    const latest = library.list(root)
    await expect(first).rejects.toMatchObject({name:'AbortError'})
    await expect(latest).resolves.toMatchObject({files:[{path:original}]})
    const second = library.list(root,{recursive:true})
    library.cancelScan()
    await expect(second).rejects.toMatchObject({name:'AbortError'})
    const both = await Promise.all([library.list(root,{recursive:true}),library.branches(root)])
    expect(both[0].files).toHaveLength(1)
    expect(both[1]).toEqual([])
  })

  it('stops a very large recursive enumeration and marks the result as incomplete', async () => {
    const other = {name:'other.txt',isFile:() => true,isDirectory:() => false}
    let exhausted = false
    vi.spyOn(io,'opendir').mockImplementationOnce(async () => (async function* () {
      for (let n = 0; n < 200000; n++) yield other
      exhausted = true
    })())
    await expect(library.list(root,{recursive:true})).resolves.toMatchObject({
      path:root, partial:true, recursive:true, files:[],
    })
    expect(exhausted).toBe(false)
  })

  it('returns responsive locations even if a drive cannot finish its initial probe', async () => {
    const originalStat = io.stat
    vi.spyOn(io,'stat').mockImplementation((target,...args) => target === root
      ? originalStat(target,...args) : new Promise(() => {}))
    expect(await library.roots()).toEqual([{name:'Music',path:root}])
  })

  it.runIf(process.platform === 'win32')('recognizes the Windows hidden attribute independently of the folder name', async () => {
    const dir = path.join(root,'普通目录 & 100%')
    fs.mkdirSync(dir)
    const attrib = path.join(process.env.SystemRoot,'System32','attrib.exe')
    execFileSync(attrib,['+H',dir],{ windowsHide:true })
    fs.writeFileSync(path.join(dir,'invisible.wav'),'hidden')
    const labels = await library.driveLabels()
    expect(Object.entries(labels).every(([key,value]) => /^[A-Z]:$/.test(key) && typeof value === 'string')).toBe(true)
    expect(await library.branches(root)).toEqual([])
    expect(await library.branches(root,true)).toMatchObject([{path:dir}])
    expect((await library.list(root,{recursive:true})).files).toHaveLength(1)
    expect((await library.list(root,{recursive:true,showHidden:true})).files).toHaveLength(2)
  })

  it.runIf(process.platform === 'win32')('falls back to directory names if the Windows helper is unavailable', async () => {
    vi.stubEnv('SystemRoot',path.join(root,'unavailable'))
    for (const child of ['Clip','.private','$RECYCLE.BIN','System Volume Information']) fs.mkdirSync(path.join(root,child))
    expect(await library.driveLabels()).toEqual({})
    expect((await library.branches(root)).map(item => item.name)).toEqual(['Clip'])
    expect(await library.branches(root,true)).toHaveLength(4)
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
    expect(await one).toMatchObject({ title: '雨夜', artist: '乐手', album: '夜行', duration: 2, sampleRate: 8000, channels: 1, bitsPerSample: 16 })
    const result = await library.analyze(file)
    expect(result.duration).toBe(2)
    expect(result.bitrate).toBeGreaterThan(0)
    expect(result.peaks.length).toBeGreaterThan(3000)
    expect(result.peaks.length).toBeLessThanOrEqual(8192)
    expect(Math.max(...result.peaks.slice(0, result.peaks.length / 2))).toBe(0)
    expect(Math.max(...result.peaks)).toBeCloseTo(0.5)
    expect(fs.readdirSync(root)).toHaveLength(2)
  })

  it('keeps waveform timing and peak level for opposite-phase stereo and isolated surround channels', async () => {
    const mono = await library.analyze(original)
    expect(mono.bitsPerSample).toBe(16)
    for (const gains of [[1, -1], [0, 1], [0, 0, 0, 0, 0, 1]]) {
      const file = path.join(root, gains.join('_') + '.wav')
      fs.writeFileSync(file, sample(gains))
      const result = await library.analyze(file)
      expect(result.channels).toBe(gains.length)
      expect(result.duration).toBe(mono.duration)
      expect(result.peaks).toEqual(mono.peaks)
    }
  })

  it('reports explicit PCM precision without interpreting compressed codes as source bit depth', async () => {
    for (const [codec, depth] of [['pcm_s24le', 24], ['adpcm_ima_wav', undefined]]) {
      const file = path.join(root, codec + '.wav')
      execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-i', original, '-c:a', codec, file], { windowsHide: true })
      expect((await library.metadata(file)).bitsPerSample).toBe(depth)
    }
  })

  it('reuses complete waveforms, rechecks replacements and does not restore stale work across a rescan', async () => {
    const first = await library.analyze(original)
    expect(await library.analyze(original)).toBe(first)
    const canceled = library.analyze(original)
    const latest = library.analyze(original)
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' })
    expect(await latest).toBe(first)
    library.clearMetadata()
    const inFlight = library.analyze(original)
    library.clearMetadata()
    const prior = await inFlight
    expect(prior).not.toBe(first)
    const fresh = await library.analyze(original)
    expect(fresh).not.toBe(prior)
    expect(await library.analyze(original)).toBe(fresh)
    fs.writeFileSync(original, sample([0]))
    const modified = new Date(Date.now() - 5000)
    fs.utimesSync(original, modified, modified)
    expect(Math.max(...(await library.analyze(original)).peaks)).toBe(0)
    fs.unlinkSync(original)
    await expect(library.analyze(original)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('evicts the least recently used waveform after 32 distinct tracks', async () => {
    const first = await library.analyze(original)
    const clips = Array.from({ length: 32 }, (_, index) => path.join(root, index + '.wav'))
    for (const file of clips) fs.copyFileSync(original, file)
    const second = await library.analyze(clips[0])
    for (const file of clips.slice(1, -1)) await library.analyze(file)
    expect(await library.analyze(original)).toBe(first)
    await library.analyze(clips.at(-1))
    expect(await library.analyze(original)).toBe(first)
    expect(await library.analyze(clips[0])).not.toBe(second)
  }, 20000)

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
