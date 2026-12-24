/* global document, window */
// Windows, from oxlyc (both arguments must be absolute paths):
// node tests/ux/music-player-portable.e2e.mjs "D:\release\Dopi Player.exe" "D:\build\media\ffmpeg.exe"
// The external encoder only creates the fixtures. The player gets no project
// files, encoder path, existing profile, npm environment or developer PATH.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright'

const run = promisify(execFile)
const [, , source, encoder] = process.argv
assert.equal(process.platform, 'win32', 'Requires Windows')
for (const file of [source, encoder]) {
  assert.ok(file && path.isAbsolute(file) && /\.exe$/i.test(file), 'Expected absolute paths to the portable EXE and ffmpeg.exe')
  assert.ok((await stat(file)).isFile(), file)
}
const base = path.resolve(os.tmpdir())
const root = await mkdtemp(path.join(base, 'dopi-player-e2e-'))
const bin = path.join(root, '独立 播放器')
const exe = path.join(bin, '本地 音乐播放器.exe')
const home = path.join(root, 'User')
const library = path.join(home, 'Music', '测试 音频')
const temp = path.join(root, 'Temp')
const profile = path.join(root, 'Profile')
const wav = path.join(library, '雨夜 01.wav')
const aiff = path.join(library, '清晨 02.aiff')
const win = process.env.SystemRoot
const system = path.join(win, 'System32')
const env = {
  SystemRoot: win, WINDIR: win, SystemDrive: win.slice(0, 2), ComSpec: path.join(system, 'cmd.exe'),
  PATH: [system, win, path.join(system, 'Wbem'), path.join(system, 'WindowsPowerShell', 'v1.0')].join(';'),
  PATHEXT: '.COM;.EXE;.BAT;.CMD', USERPROFILE: home, HOME: home, TEMP: temp, TMP: temp,
  HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
  APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
}
const options = { cwd: bin, env, windowsHide: true }
const running = new Set()
const errors = []

async function fixtures() {
  for (const dir of [bin, library, temp, profile, env.APPDATA, env.LOCALAPPDATA, path.join(home, 'Desktop')]) {
    await mkdir(dir, { recursive: true })
  }
  for (const [file, hz, codec] of [[wav, 440, 'pcm_s24le'], [aiff, 660, 'pcm_s16be']]) {
    await run(encoder, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      'sine=frequency=' + hz + ':sample_rate=44100:duration=30', '-c:a', codec, file],
    { ...options, cwd: root, timeout: 30_000 })
  }
  await copyFile(source, exe)
  assert.deepEqual(await readdir(bin), [path.basename(exe)])
}

async function freePort() {
  const socket = createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  return port
}

function launch(file, port) {
  // Dropping a file onto the EXE in Explorer passes its absolute path.
  const args = ['--user-data-dir=' + profile, '--mute-audio']
  if (port) args.push('--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port)
  if (file) args.push(file)
  const child = spawn(exe, args, { ...options, stdio: 'ignore' })
  running.add(child)
  child.once('error', error => { child.failure = error; running.delete(child) })
  child.once('exit', () => running.delete(child))
  return child
}

async function waitExit(child) {
  const until = Date.now() + 45_000
  while (running.has(child) && Date.now() < until) await delay(100)
  if (child.failure) throw child.failure
  assert.ok(!running.has(child), 'Portable launcher did not exit')
  assert.equal(child.exitCode, 0, 'Portable launcher failed')
}

async function connect(child, port) {
  const url = 'http://127.0.0.1:' + port
  const until = Date.now() + 90_000
  while (Date.now() < until) {
    if (!running.has(child)) throw child.failure || Error('Exited before CDP was ready (' + child.exitCode + ')')
    const targets = await fetch(url + '/json/list', { signal: AbortSignal.timeout(1200) })
      .then(response => response.json()).catch(() => [])
    const player = targets.find(({ type, url }) => {
      if (type !== 'page' || !url.startsWith('file:///') || !url.endsWith('/resources/app.asar/ui/index.html')) return false
      const relative = path.relative(temp, fileURLToPath(url))
      return !path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)
    })
    if (player) {
      const browser = await chromium.connectOverCDP(url, { timeout: 15_000 })
      const page = browser.contexts().flatMap(context => context.pages()).find(page => page.url() === player.url)
      assert.ok(page, 'Expected a player window in the isolated unpack directory')
      page.on('pageerror', error => errors.push(error.message))
      return { browser, page }
    }
    await delay(150)
  }
  throw Error('Timed out waiting for packaged player in the isolated TEMP directory')
}

async function playing(page, file, bits) {
  await page.waitForFunction(file => {
    const audio = document.querySelector('#audio')
    return document.querySelector('#trackTitle')?.title === file &&
      document.querySelector('#waveform')?.dataset.state === 'ready' &&
      audio && !audio.paused && audio.currentTime > .1 && audio.readyState >= 2
  }, file, { timeout: 35_000 })
  const info = await page.locator('#trackInfo').textContent()
  assert.ok(info.includes('44.1 kHz') && info.includes(bits + '-bit'), info)
  const media = fileURLToPath(await page.locator('#audio').evaluate(audio => audio.currentSrc))
  assert.ok((await stat(media)).size > 0)
  console.log('Playing with waveform:', path.basename(file), info)
  return media
}

async function session(restart) {
  const port = await freePort()
  const first = launch(restart ? undefined : wav, port)
  const { browser, page } = await connect(first, port)
  const archive = path.resolve(fileURLToPath(page.url()), '../..')
  assert.equal(path.basename(archive), 'app.asar')
  let scratch
  try {
    if (restart) {
      // An ordinary double-click restores the last directory without autoplay.
      const row = page.locator('#tracks .track').filter({ hasText: path.basename(wav) })
      await row.waitFor()
      assert.ok(await page.locator('#audio').evaluate(audio => audio.paused))
      await row.click()
    }
    assert.equal(await playing(page, wav, 24), wav)
    for (const id of ['tracks','waveform']) {
      const outline = await page.locator('#' + id).evaluate(el => {
        el.focus()
        return window.getComputedStyle(el).outlineStyle
      })
      assert.equal(outline, 'none')
    }
    assert.ok((await stat(path.join(profile, 'local-player'))).isDirectory(), 'Profile escaped isolation')
    assert.equal(await page.locator('#language').inputValue(), restart ? 'en' : 'zh')
    if (!restart) {
      const second = launch(aiff)
      await waitExit(second)
      assert.ok(running.has(first), 'First player exited during handoff')
      const converted = await playing(page, aiff, 16)
      scratch = path.dirname(converted)
      assert.equal(path.dirname(scratch), temp)
      assert.match(path.basename(scratch), /^music-playback-/)
      assert.equal(path.extname(converted), '.flac')
      assert.equal(page.context().pages().length, 1, 'Handoff opened another player window')
      await page.locator('#language').selectOption('en')
    }
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  } finally {
    if (!page.isClosed()) await page.close().catch(() => {})
    await browser.close().catch(() => {})
    await waitExit(first)
  }
  if (scratch) await assert.rejects(stat(scratch), { code: 'ENOENT' })
  await assert.rejects(stat(archive), { code: 'ENOENT' })
  assert.deepEqual(await readdir(bin), [path.basename(exe)])
}

try {
  await fixtures()
  await session(false)
  await session(true)
  assert.deepEqual(errors, [])
  console.log('PASS portable EXE, WAV, AIFF handoff, focus, runtime/codec cleanup, language and directory on plain relaunch')
} finally {
  // Last resort for a failed startup. Only a still-live direct child from
  // this run may be targeted. Never enumerate or kill by process name.
  for (const child of running) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue
    await run(path.join(system, 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
      { ...options, timeout: 10_000 }).catch(error => console.warn(error.message))
  }
  assert.equal(path.dirname(root), base)
  assert.ok(path.basename(root).startsWith('dopi-player-e2e-'))
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
