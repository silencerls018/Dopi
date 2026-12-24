const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { createFolderAttributes } = require('./folder-attributes')

function localPath(value) {
  return typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0') && !/^[\\/]{2}/.test(value) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/][^:]*$/i.test(value))
}

const native = new Set('mp3 wav flac ogg oga opus m4a aac'.split(' '))
const audioExtensions = [...native,
  ...'wave w64 rf64 bwf aiff aif aifc au caf alac mp1 mp2 wma mka weba ac3 eac3 dts amr ape wv mpc tta tak dsf spx mod xm s3m it'.split(' ')]
const extension = file => path.extname(file).slice(1).toLowerCase()
const isAudio = file => typeof file === 'string' && audioExtensions.includes(extension(file))
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const byName = (a, b) => order.compare(a.name, b.name)

// A renamed playlist must not make the decoder follow URLs or additional files.
const formats = 'mp3,wav,w64,flac,ogg,mov,mp4,m4a,3gp,3g2,mj2,aac,aiff,au,caf,asf,matroska,webm,ac3,eac3,dts,amr,ape,wv,mpc,mpc8,tta,tak,dsf,libopenmpt'
const input = file => ['-protocol_whitelist', 'file', '-format_whitelist', formats, '-i', file]
const decode = file => ['-v', 'error', '-nostdin', '-threads', '1', ...input(file), '-map', '0:a:0', '-vn']

function checkedPath(file) {
  if (!localPath(file)) throw new Error('INVALID_PATH')
  return path.resolve(file)
}

async function audioFile(value) {
  const file = checkedPath(value)
  if (!isAudio(file)) throw new Error('INVALID_AUDIO')
  const info = await fs.stat(file)
  if (!info.isFile() || !info.size) throw new Error('INVALID_AUDIO')
  return { file, info }
}

const commonHidden = /^(?:\$recycle\.bin|recycler|system volume information|\$windows\.~[a-z]+|config\.msi)$/i
const hiddenName = name => name.startsWith('.') || commonHidden.test(name)

async function checkFolder(directory) {
  // Dirent filters links inside a directory. Recheck the destination itself
  // because a mount or folder may have changed since the branch was shown.
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error('INVALID_DIRECTORY')
}

async function visibleFolders(root, folders, showHidden, attributes, signal) {
  if (!folders.length) return folders
  const flags = await attributes.read(root,signal)
  signal.throwIfAborted()
  return folders.filter(({name}) => flags?.[name] !== 'link' &&
    (showHidden || (flags?.[name] !== 'hidden' && !hiddenName(name))))
}

// Only inspect a small, bounded first page for the expansion arrow. Large
// trees and uncertain cases remain expandable until the user opens them.
async function probeBranch(folder, showHidden) {
  try {
    await checkFolder(folder.path)
    let seen = 0
    for await (const entry of await fs.opendir(folder.path, { bufferSize: 32 })) {
      if (entry.isDirectory() && (showHidden || !hiddenName(entry.name))) { folder.hasChildren = true; return }
      if (++seen === 32) return
    }
    folder.hasChildren = false
  } catch { /* Unavailable folders can become accessible later. */ }
}

async function readBranches(directory, showHidden, attributes, signal) {
  signal.throwIfAborted()
  const root = checkedPath(directory)
  await checkFolder(root)
  const entries = await fs.readdir(root, { withFileTypes: true })
  const folders = entries.filter(entry => entry.isDirectory()).map(({ name }) => ({ name, path:path.join(root,name) }))
  return branchItems(root,folders,showHidden,attributes,signal)
}

async function branchItems(root,folders,showHidden,attributes,signal) {
  const result = await visibleFolders(root,folders,showHidden,attributes,signal)
  if (result.length <= 24) {
    for (let i = 0; i < result.length; i += 6) {
      signal.throwIfAborted()
      await Promise.all(result.slice(i,i+6).map(item => probeBranch(item,showHidden)))
    }
  }
  return result.sort(byName)
}

// A normal folder remains unbounded. Explicit recursive scans have I/O and
// memory budgets, and return partial results rather than blocking on a drive.
const maxFolders = 4096, maxFiles = 25000, maxEntries = 150000
async function listDirectory(directory, recursive, showHidden, attributes, signal, browse) {
  signal.throwIfAborted()
  const root = checkedPath(directory), parent = path.dirname(root)
  const result = { path:root, parent:parent === root ? '' : parent, folders:[], files:[] }
  if (recursive) Object.assign(result,{ recursive:true, partial:false })
  const queue = [root]
  let visited = 0
  for (let index = 0; index < queue.length; index++) {
    signal.throwIfAborted()
    const dir = queue[index], folders = [], audio = []
    let capped = false
    try {
      await checkFolder(dir)
      const entries = recursive ? await fs.opendir(dir, {bufferSize:128}) : await fs.readdir(dir, {withFileTypes:true})
      for await (const entry of entries) {
        signal.throwIfAborted()
        if (recursive && ++visited > maxEntries) { capped = true; break }
        if (entry.isDirectory()) {
          if (recursive && folders.length >= maxFolders) result.partial = true
          else folders.push({ name:entry.name, path:path.join(dir,entry.name) })
        } else if (entry.isFile() && isAudio(entry.name)) {
          if (recursive && result.files.length + audio.length >= maxFiles) { capped = true; break }
          audio.push(entry.name)
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      if (!index) throw error
      result.partial = true
      continue
    }
    if (!index) result.folders = browse && !recursive
      ? await branchItems(root,folders,showHidden,attributes,signal)
      : folders.sort(byName)
    if (recursive && !capped) {
      const children = await visibleFolders(dir,folders,showHidden,attributes,signal)
      for (const child of children.sort(byName)) {
        if (queue.length === maxFolders) { result.partial = true; break }
        queue.push(child.path)
      }
    }
    for (let i = 0; i < audio.length; i += 24) {
      signal.throwIfAborted()
      await Promise.all(audio.slice(i, i + 24).map(async name => {
        const file = path.join(dir,name)
        const info = await fs.lstat(file).catch(() => null)
        if (!info?.isFile()) { if (recursive) result.partial = true; return }
        const item = { name, path:file, size:info.size, mtime:info.mtimeMs, ext:extension(name) }
        if (recursive) item.relativePath = path.relative(root,file)
        result.files.push(item)
      }))
    }
    if (capped) { result.partial = true; break }
  }
  signal.throwIfAborted()
  result.files.sort((a,b) => byName(a,b) || order.compare(a.path,b.path))
  return result
}

// One initial bin spans a complete interleaved frame. Taking the largest
// absolute sample across channels keeps hard-panned and opposite-phase audio
// visible. Pairwise compaction preserves frame alignment and bounded memory.
function peakStream(channels) {
  const bins = new Uint16Array(8192)
  let samples = 0, width = channels, low = -1
  function push(value) {
    if (samples === bins.length * width) {
      for (let i = 0; i < bins.length / 2; i++) bins[i] = Math.max(bins[i * 2], bins[i * 2 + 1])
      bins.fill(0, bins.length / 2)
      width *= 2
    }
    const i = Math.floor(samples++ / width)
    bins[i] = Math.max(bins[i], Math.abs(value))
  }
  return {
    write(chunk) {
      let i = 0
      if (low >= 0) { push(low + chunk.readInt8(i++) * 256); low = -1 }
      for (; i + 1 < chunk.length; i += 2) push(chunk.readInt16LE(i))
      if (i < chunk.length) low = chunk[i]
    },
    finish(sampleRate) {
      if (!samples) throw new Error('EMPTY_AUDIO')
      if (low >= 0 || samples % channels) throw new Error('INCOMPLETE_AUDIO_FRAME')
      return { peaks: Array.from(bins.subarray(0, Math.ceil(samples / width)), value => value / 32768),
        duration: samples / channels / sampleRate }
    },
  }
}

function run(binary, args, signal, onData, mediaTools) {
  signal.throwIfAborted()
  const exe = mediaTools?.[binary] || (binary === 'probe'
    ? require('@ffprobe-installer/ffprobe').path : require('@ffmpeg-installer/ffmpeg').path)
  return new Promise((resolve, reject) => {
    const child = spawn(exe.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1'), args, {
      windowsHide: true, stdio: ['ignore', onData ? 'pipe' : 'ignore', 'ignore'], signal,
      timeout: binary === 'probe' ? 12000 : 120000,
    })
    let failure
    child.stdout?.once('error', error => { failure = error; child.kill() })
    child.stdout?.on('data', chunk => {
      if (failure) return
      try { onData(chunk) } catch (error) { failure = error; child.kill() }
    })
    // Wait for close after abort so temporary files are unlocked on Windows.
    child.once('error', error => { failure = error })
    child.once('close', code => {
      if (signal.aborted) reject(signal.reason)
      else if (failure || code !== 0) reject(failure || new Error('DECODE_FAILED'))
      else resolve()
    })
  })
}

async function probe(file, signal, mediaTools) {
  const chunks = []
  let length = 0
  await run('probe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries',
    'stream=codec_name,sample_rate,channels,duration,bit_rate,bits_per_raw_sample,bits_per_sample:stream_tags=title,artist,album:format=duration,bit_rate:format_tags=title,artist,album',
    '-of', 'json', ...input(file)], signal, chunk => {
    length += chunk.length
    if (length > 512 * 1024) throw new Error('METADATA_TOO_LARGE')
    chunks.push(chunk)
  }, mediaTools)
  const { streams, format } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const stream = streams?.[0]
  if (!stream) throw new Error('INVALID_AUDIO')
  const tags = {}
  for (const source of [format?.tags, stream.tags]) {
    for (const [name, value] of Object.entries(source || {})) tags[name.toLowerCase()] = String(value).slice(0, 1024)
  }
  // Decoder sample formats can be wider than the original recording. Never
  // infer source precision from the output format or compressed bit rate.
  const pcmBits = stream.codec_name?.startsWith('pcm_') ? stream.bits_per_sample : undefined
  const bitsPerSample = [stream.bits_per_raw_sample, pcmBits].map(Number)
    .find(bits => Number.isInteger(bits) && bits > 0 && bits <= 64)
  return { title: tags.title || '', artist: tags.artist || '', album: tags.album || '',
    ...(bitsPerSample ? { bitsPerSample } : {}),
    sampleRate: Number(stream.sample_rate) || 0, channels: Number(stream.channels) || 0,
    duration: Number(stream.duration) || Number(format?.duration) || 0,
    bitrate: Math.round((Number(stream.bit_rate) || Number(format?.bit_rate) || 0) / 1000) }
}

const fileKey = (file, info) => JSON.stringify([file, info.size, info.mtimeMs, info.ctimeMs, info.ino])
// 32 × 8192 peaks, about 2 MiB of numeric values at most. No PCM or audio
// copies are retained, and clearing the browser cache invalidates both maps.
const waveformLimit = 32
function createLibrary({ music, desktop, home, temp, mediaTools }) {
  const lifetime = new AbortController()
  const attributes = createFolderAttributes()
  const tasks = new Set(), outputs = new Set()
  const cached = new Map(), pending = new Map(), queue = []
  const waveforms = new Map()
  let cacheEpoch = 0
  let analysis, conversion, scratch, previous, scan
  let probing = 0
  function track(task) {
    tasks.add(task)
    const done = () => tasks.delete(task)
    task.then(done, done)
    return task
  }

  async function roots() {
    const targets = [['Music', music], ['Desktop', desktop], ['Home', home]]
    if (process.platform === 'win32') {
      for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') targets.push([letter + ':', letter + ':\\'])
    } else targets.push(['/', '/'])
    // Unavailable removable and mapped drives can hold stat open for many
    // seconds. Keep the successful roots in their original order and let a
    // subsequent refresh discover any drives that didn't respond in time.
    const found = []
    const probes = targets.map(async ([name, file], index) => {
      if (!localPath(file) || !(await fs.stat(file).catch(() => null))?.isDirectory()) return
      const item = { name, path:path.resolve(file) }
      if (/^[A-Z]:$/.test(name)) item.system = name === process.env.SystemDrive?.toUpperCase()
      found[index] = item
    })
    let timeout
    try {
      await Promise.race([Promise.all(probes), new Promise(resolve => { timeout = setTimeout(resolve,500) })])
    } finally { clearTimeout(timeout) }
    return found.filter((item, i) => item && found.findIndex(other => other?.path === item.path) === i)
  }

  function cancelScan() { scan?.abort() }
  function list(directory, options = {}) {
    cancelScan()
    const recursive = options.recursive === true
    scan = recursive ? new AbortController() : null
    const signal = scan ? AbortSignal.any([lifetime.signal,scan.signal]) : lifetime.signal
    return track(listDirectory(directory,recursive,options.showHidden === true,attributes,signal,options.browse === true))
  }

  function clearMetadata() {
    cacheEpoch++
    cached.clear()
    waveforms.clear()
    pending.clear()
  }
  async function readMetadata(value, epoch) {
    const { file, info } = await audioFile(value)
    const key = fileKey(file, info)
    if (cached.has(key)) return cached.get(key)
    const data = await probe(file, lifetime.signal, mediaTools)
    if (key !== fileKey(file, await fs.stat(file))) throw new Error('AUDIO_CHANGED')
    if (epoch !== cacheEpoch) return data
    if (cached.size >= 256) cached.delete(cached.keys().next().value)
    cached.set(key, data)
    return data
  }
  function pump() {
    while (probing < 2 && queue.length) {
      const { file, resolve, reject, epoch } = queue.shift()
      probing++
      track(readMetadata(file, epoch)).finally(() => {
        if (epoch === cacheEpoch) pending.delete(file)
        probing--
        pump()
      }).then(resolve, reject)
    }
  }
  function metadata(file, priority = false) {
    if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason)
    if (pending.has(file)) {
      const index = priority ? queue.findIndex(job => job.file === file) : -1
      if (index > 0) queue.unshift(queue.splice(index, 1)[0])
      return pending.get(file)
    }
    const task = new Promise((resolve, reject) => {
      const job = { file, resolve, reject, epoch: cacheEpoch }
      if (priority) queue.unshift(job)
      else queue.push(job)
    })
    pending.set(file, task)
    pump()
    return task
  }

  async function analyze(value) {
    lifetime.signal.throwIfAborted()
    analysis?.abort()
    analysis = new AbortController()
    const { signal } = analysis
    const epoch = cacheEpoch
    const { file, info } = await audioFile(value)
    signal.throwIfAborted()
    const key = fileKey(file, info)
    const hit = waveforms.get(key)
    if (hit) {
      waveforms.delete(key)
      waveforms.set(key, hit)
      return hit
    }
    const data = await metadata(file, true)
    signal.throwIfAborted()
    const channels = data.channels || 2
    const waveform = peakStream(channels)
    await track(run('decode', [...decode(file), '-ac', String(channels), '-f', 's16le', 'pipe:1'], signal, waveform.write, mediaTools))
    const latest = await fs.stat(file)
    signal.throwIfAborted()
    if (key !== fileKey(file, latest)) throw new Error('AUDIO_CHANGED')
    const result = { ...data, ...waveform.finish(data.sampleRate || 44100) }
    if (epoch === cacheEpoch) {
      if (waveforms.size >= waveformLimit) waveforms.delete(waveforms.keys().next().value)
      waveforms.set(key, result)
    }
    return result
  }

  async function remove(output) {
    if (!output || !outputs.has(output)) return
    try { await fs.unlink(output); outputs.delete(output) }
    catch (error) { if (error.code === 'ENOENT') outputs.delete(output) }
  }
  async function prepare(value, force) {
    lifetime.signal.throwIfAborted()
    conversion?.abort()
    conversion = new AbortController()
    const { signal } = conversion
    const { file } = await audioFile(value)
    signal.throwIfAborted()
    let source = file
    if (force || !native.has(extension(file))) {
      scratch ||= fs.mkdtemp(path.join(checkedPath(temp), 'music-playback-'))
      source = path.join(await scratch, randomUUID() + '.flac')
      signal.throwIfAborted()
      outputs.add(source)
      try {
        await run('decode', [...decode(file), '-map_metadata', '-1', '-threads', '1', '-c:a', 'flac',
          '-compression_level', '1', '-n', source], signal, undefined, mediaTools)
      } catch (error) { await remove(source); throw error }
    }
    const old = previous
    previous = source === file ? null : source
    await remove(old)
    signal.throwIfAborted()
    return { path: file, url: pathToFileURL(source).href }
  }
  async function dispose() {
    lifetime.abort()
    attributes.dispose()
    analysis?.abort()
    conversion?.abort()
    for (const job of queue.splice(0)) job.reject(lifetime.signal.reason)
    clearMetadata()
    await Promise.allSettled([...tasks])
    await Promise.all([...outputs].map(remove))
    // Only remove this session's empty directory. Never sweep the user's temp root.
    if (scratch) await scratch.then(dir => fs.rmdir(dir)).catch(() => {})
  }
  return { roots, list, cancelScan, driveLabels:attributes.driveLabels,
    branches:(directory,showHidden) => track(readBranches(directory,showHidden === true,attributes,lifetime.signal)),
    metadata, analyze, clearMetadata,
    media: (file, force = false) => track(prepare(file, force)), dispose }
}

module.exports = { createLibrary, isAudio, audioExtensions, localPath }
