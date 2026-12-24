const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { workspace } = require('./player-app.cjs')

const electronVersion = '45.8.2'
const build = 'ffmpeg-n9.1-56-ge31618adba-win64-lgpl-shared-9.1'
const dependencies = {
  electron: {
    url: 'https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-win32-x64.zip',
    sha: '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3',
  },
  ffmpeg: {
    url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-23-12-40/ffmpeg-n9.1-56-ge31618adba-win64-lgpl-shared-9.1.zip',
    sha: '34a0ddaa6fb0332271b75da9f5f8cc75a08155990e5be2786678d6719e08a926',
  },
}
const binaries = ['ffmpeg.exe', 'ffprobe.exe', 'avfilter-12.dll', 'avcodec-63.dll', 'avutil-61.dll',
  'avformat-63.dll', 'avdevice-63.dll', 'swscale-10.dll', 'swresample-7.dll']
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

function unpack(stage, name) {
  const { url, sha } = dependencies[name]
  const cache = path.join(workspace, 'downloads')
  fs.mkdirSync(cache, { recursive: true })
  const archive = path.join(cache, name + '-' + sha.slice(0, 12) + '.zip')
  if (!fs.existsSync(archive)) {
    const partial = path.join(stage, name + '.part')
    execFileSync('curl.exe', ['-fLsS', '--retry', '2', '--proto', '=https', '-o', partial, url], { windowsHide: true })
    if (sha256(partial) !== sha) throw Error('Invalid download ' + name)
    fs.renameSync(partial, archive)
  }
  if (sha256(archive) !== sha) throw Error('Invalid cached archive ' + archive)
  const dir = path.join(stage, name)
  fs.mkdirSync(dir)
  execFileSync('tar.exe', ['-xf', archive, '-C', dir], { windowsHide: true })
  return dir
}

function verifyMedia(dir) {
  for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
    const version = execFileSync(path.join(dir, exe), ['-version'], { windowsHide: true, encoding: 'utf8' })
    if (!version.includes('e31618adba') || /--enable-(?:gpl|nonfree)/.test(version)) throw Error('Unexpected codec build')
    console.log(version.split('\n')[0])
  }
}

function prepareRuntime(stage) {
  const electronDist = unpack(stage, 'electron')
  const source = path.join(unpack(stage, 'ffmpeg'), build)
  const media = path.join(stage, 'media')
  fs.mkdirSync(media)
  for (const file of binaries) fs.copyFileSync(path.join(source, 'bin', file), path.join(media, file))
  fs.copyFileSync(path.join(source, 'LICENSE.txt'), path.join(media, 'LICENSE.txt'))
  fs.writeFileSync(path.join(media, 'NOTICE.txt'), [
    'This app uses unmodified FFmpeg and FFprobe in separate processes (LGPL, see LICENSE.txt).',
    'FFmpeg source: https://github.com/FFmpeg/FFmpeg/tree/e31618adba',
    'Build scripts and dependency sources: https://github.com/FFmpeg-Builds/FFmpeg-Builds',
    'Build: ' + dependencies.ffmpeg.url, 'SHA-256: ' + dependencies.ffmpeg.sha,
    'Electron: ' + dependencies.electron.url, 'SHA-256: ' + dependencies.electron.sha,
  ].join('\r\n'))
  verifyMedia(media)
  return { media, electronDist }
}

module.exports = { prepareRuntime, verifyMedia, sha256, electronVersion }
