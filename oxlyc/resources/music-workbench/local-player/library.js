const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')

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

async function list(directory) {
  const root = checkedPath(directory)
  const entries = await fs.readdir(root, { withFileTypes: true })
  const folders = [], files = []
  const audio = []
  for (const entry of entries) {
    if (entry.isDirectory()) folders.push({ name: entry.name, path: path.join(root, entry.name) })
    else if (entry.isFile() && isAudio(entry.name)) audio.push(entry.name)
  }
  // Bound outstanding stat calls even on a drive with a very large sample library.
  for (let i = 0; i < audio.length; i += 24) {
    await Promise.all(audio.slice(i, i + 24).map(async name => {
      const file = path.join(root, name)
      const info = await fs.stat(file).catch(() => null)
      if (info?.isFile()) files.push({ name, path: file, size: info.size, mtime: info.mtimeMs, ext: extension(name) })
    }))
  }
  const parent = path.dirname(root)
  return { path: root, parent: parent === root ? '' : parent, folders: folders.sort(byName), files: files.sort(byName) }
}

// Stream the mono samples and compact in pairs as the song grows. Memory stays
// fixed even if the container has an incorrect duration or no duration tag.
function peakStream() {
  const bins = new Uint16Array(8192)
  let samples = 0, width = 1, low = -1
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
      return { peaks: Array.from(bins.subarray(0, Math.ceil(samples / width)), value => value / 32768),
        duration: samples / sampleRate }
    },
  }
}

function run(binary, args, signal, onData) {
  signal.throwIfAborted()
  const exe = binary === 'probe' ? require('@ffprobe-installer/ffprobe').path : require('@ffmpeg-installer/ffmpeg').path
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

async function probe(file, signal) {
  const chunks = []
  let length = 0
  await run('probe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries',
    'stream=sample_rate,channels,duration,bit_rate:stream_tags=title,artist,album:format=duration,bit_rate:format_tags=title,artist,album',
    '-of', 'json', ...input(file)], signal, chunk => {
    length += chunk.length
    if (length > 512 * 1024) throw new Error('METADATA_TOO_LARGE')
    chunks.push(chunk)
  })
  const { streams, format } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const stream = streams?.[0]
  if (!stream) throw new Error('INVALID_AUDIO')
  const tags = {}
  for (const source of [format?.tags, stream.tags]) {
    for (const [name, value] of Object.entries(source || {})) tags[name.toLowerCase()] = String(value).slice(0, 1024)
  }
  return { title: tags.title || '', artist: tags.artist || '', album: tags.album || '',
    sampleRate: Number(stream.sample_rate) || 0, channels: Number(stream.channels) || 0,
    duration: Number(stream.duration) || Number(format?.duration) || 0,
    bitrate: Math.round((Number(stream.bit_rate) || Number(format?.bit_rate) || 0) / 1000) }
}

function createLibrary({ music, desktop, home, temp }) {
  const lifetime = new AbortController()
  const tasks = new Set(), outputs = new Set()
  const cached = new Map(), pending = new Map(), queue = []
  let analysis, conversion, scratch, previous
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
    const found = await Promise.all(targets.map(async ([name, file]) => {
      if (localPath(file) && (await fs.stat(file).catch(() => null))?.isDirectory()) return { name, path: path.resolve(file) }
    }))
    return found.filter((item, i) => item && found.findIndex(other => other?.path === item.path) === i)
  }

  async function readMetadata(value) {
    const { file, info } = await audioFile(value)
    const key = JSON.stringify([file, info.size, info.mtimeMs])
    if (cached.has(key)) return cached.get(key)
    const data = await probe(file, lifetime.signal)
    if (cached.size >= 256) cached.delete(cached.keys().next().value)
    cached.set(key, data)
    return data
  }
  function pump() {
    while (probing < 2 && queue.length) {
      const { file, resolve, reject } = queue.shift()
      probing++
      track(readMetadata(file)).finally(() => {
        pending.delete(file)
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
      const job = { file, resolve, reject }
      if (priority) queue.unshift(job)
      else queue.push(job)
    })
    pending.set(file, task)
    pump()
    return task
  }

  async function analyze(file) {
    analysis?.abort()
    analysis = new AbortController()
    const { signal } = analysis
    const data = await metadata(file, true)
    signal.throwIfAborted()
    const waveform = peakStream()
    await track(run('decode', [...decode(checkedPath(file)), '-ac', '1', '-f', 's16le', 'pipe:1'], signal, waveform.write))
    const result = waveform.finish(data.sampleRate || 44100)
    return { ...data, ...result }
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
          '-compression_level', '1', '-n', source], signal)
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
    analysis?.abort()
    conversion?.abort()
    for (const job of queue.splice(0)) job.reject(lifetime.signal.reason)
    pending.clear()
    cached.clear()
    await Promise.allSettled([...tasks])
    await Promise.all([...outputs].map(remove))
    // Only remove this session's empty directory. Never sweep the user's temp root.
    if (scratch) await scratch.then(dir => fs.rmdir(dir)).catch(() => {})
  }
  return { roots, list, metadata, analyze, media: (file, force = false) => track(prepare(file, force)), dispose }
}

module.exports = { createLibrary, isAudio, audioExtensions, localPath }
