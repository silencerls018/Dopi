// Run after build:electron with node tests/ux/video-frame-performance.e2e.cjs [output-directory].
// A separate, windowless Electron process exercises the actual compiled desktop media path.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const root = process.cwd()

if (!process.versions.electron) {
  const base = path.resolve(process.argv[2] || '.tmp/video-frame-performance')
  fs.mkdirSync(base, { recursive: true })
  const dir = fs.mkdtempSync(path.join(base, 'trial-'))
  const user = path.join(dir, 'user')
  fs.mkdirSync(user)
  const env = {
    ...process.env, OXLYC_ELECTRON_USER_DATA_DIR: user, OXLYC_SETTINGS_DIR: user,
    OXLYC_PROJECTS_DIR: path.join(dir, 'projects'), HERMES_HOME: path.join(dir, 'hermes'),
    OXLYC_VIDEO_PERF_DIR: dir, TEMP: dir, TMP: dir, TMPDIR: dir,
  }
  delete env.ELECTRON_RUN_AS_NODE
  console.log(dir)
  execFileSync(require('electron'), [__filename, '--user-data-dir=' + user], {
    cwd: root, env, windowsHide: true, timeout: 120_000, stdio: 'inherit',
  })
} else {
  const { app } = require('electron')
  const dir = process.env.OXLYC_VIDEO_PERF_DIR
  assert.ok(dir && path.isAbsolute(dir))
  app.setPath('userData', process.env.OXLYC_ELECTRON_USER_DATA_DIR)
  app.setAppPath(root)
  app.whenReady().then(async () => {
    const { resolveFfmpegPath } = require(path.join(root, 'dist-electron/export/ffmpegPath.js'))
    const { createProject } = require(path.join(root, 'dist-electron/projects/repository.js'))
    const { absolutePathFromLocalAssetUrl } = require(path.join(root, 'dist-electron/assets/localAssetFile.js'))
    const { extractVideoFrameToAsset } = require(path.join(root, 'dist-electron/video/extractVideoFrame.js'))
    const videoUrl = path.join(dir, 'frames.mov')
    const ffmpeg = resolveFfmpegPath()
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
      '-frames:v', '24', '-c:v', 'png', '-threads', '1', videoUrl], { windowsHide: true })
    const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    const sourceHash = hash(videoUrl)
    const trials = []
    for (let i = 0; i < 3; i++) {
      const project = createProject({ id: 'frame-perf-' + i, name: 'Frame ' + i, payload: {} })
      const projectId = project.id
      assert.ok(path.resolve(project.lastKnownRootPath).startsWith(dir + path.sep))
      const start = performance.now()
      const results = await Promise.all(Array.from({ length: 12 }, () => extractVideoFrameToAsset({ projectId, videoUrl, which: 0.5 })))
      const elapsedMs = performance.now() - start
      const files = new Set(results.map(r => absolutePathFromLocalAssetUrl(r.url, projectId)))
      for (const file of files) assert.ok(file && file.startsWith(dir + path.sep))
      const hashes = new Set([...files].map(hash))
      assert.equal(hashes.size, 1)
      trials.push({ elapsedMs, requests: results.length, distinctAssets: files.size, imageHash: [...hashes][0] })
    }
    assert.equal(hash(videoUrl), sourceHash)
    assert.equal(fs.readdirSync(dir).filter(file => file.startsWith('oxlyc-frame-')).length, 0)
    const summary = { electron: process.versions.electron, sourceHash, trials,
      medianMs: trials.map(row => row.elapsedMs).sort((a, b) => a - b)[1] }
    fs.writeFileSync(path.join(dir, 'frames.json'), JSON.stringify(summary, null, 2))
    console.log(JSON.stringify(summary))
    app.exit(0)
  }).catch(error => { console.error(error); app.exit(1) })
}
