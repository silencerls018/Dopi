// Entry point only for the separately distributed app. No canvas or host IPC.
const path = require('node:path')
const fs = require('node:fs')
const { isAudio, localPath } = require('./library')
const { start } = require('./process')

function openTarget(argv) {
  // Shell drops and Finder open-file events pass absolute local paths.
  for (const file of argv) {
    if (!localPath(file)) continue
    try {
      const stat = fs.statSync(file)
      if (stat.isFile() && isAudio(file)) return { action: 'file', path: file }
      if (stat.isDirectory()) return { action: 'folder', path: file }
    } catch { /* A removable drive or a file may have disappeared. */ }
  }
}

const win = process.platform === 'win32'
const tool = name => path.join(process.resourcesPath, 'media', name + (win ? '.exe' : ''))
const outer = win && process.env.PORTABLE_EXECUTABLE_FILE

start({ standalone: {
  appId: 'com.dopi.audio-player',
  executable: localPath(outer) && path.extname(outer).toLowerCase() === '.exe' ? outer : process.execPath,
  mediaTools: { decode: tool('ffmpeg'), probe: tool('ffprobe') },
  openTarget,
} })
