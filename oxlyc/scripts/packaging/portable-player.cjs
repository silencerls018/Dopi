// Windows portable distribution. Stage only player assets, never the Dopi application tree.
const fs = require('node:fs')
const path = require('node:path')
const { build, Platform, Arch } = require('electron-builder')
const { assertClean, inspectTree } = require('./privacy-policy.cjs')
const { workspace, release, version, productName, appId, stagePlayer, auditPlayer } = require('./player-app.cjs')
const { prepareRuntime, verifyMedia, sha256, electronVersion } = require('./player-runtime.cjs')

async function portablePlayer() {
  if (process.platform !== 'win32') throw Error('Build the Windows player on Windows')
  fs.mkdirSync(workspace, { recursive: true })
  const stage = fs.mkdtempSync(path.join(workspace, 'build-'))
  const projectDir = path.join(stage, 'app')
  const output = path.join(stage, 'out')
  const artifactName = 'Dopi-Player-' + version + '-win-x64.exe'
  console.log('Staging player at ' + stage)
  stagePlayer(projectDir)
  const { media, electronDist } = prepareRuntime(stage)
  await build({
    projectDir,
    targets: Platform.WINDOWS.createTarget(['portable'], Arch.x64),
    publish: 'never',
    config: {
      appId, productName, electronVersion, electronDist,
      directories: { output }, files: ['**/*'], asar: true, npmRebuild: false,
      extraResources: [{ from: media, to: 'media' }],
      electronLanguages: ['zh-CN', 'zh-TW', 'en-US', 'en-GB'],
      win: { icon: path.join(projectDir, 'player-icon.ico'), executableName: productName },
      // Each launch needs a separate directory, including a second open while audio is playing.
      portable: { unpackDirName: true, requestExecutionLevel: 'user', artifactName },
    },
  })
  const unpacked = path.join(output, 'win-unpacked')
  const resources = path.join(unpacked, 'resources')
  auditPlayer(path.join(resources, 'app.asar'), projectDir)
  assertClean(inspectTree(unpacked))
  const bundledMedia = path.join(resources, 'media')
  if (fs.readdirSync(media).length !== fs.readdirSync(bundledMedia).length) throw Error('Unexpected media payload')
  for (const file of fs.readdirSync(media)) {
    if (sha256(path.join(media, file)) !== sha256(path.join(bundledMedia, file))) throw Error('Changed binary ' + file)
  }
  verifyMedia(bundledMedia)
  for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) fs.accessSync(path.join(unpacked, name))
  const source = path.join(output, artifactName)
  const sha = sha256(source)
  const dest = path.join(release, artifactName)
  fs.mkdirSync(release, { recursive: true })
  fs.copyFileSync(source, dest)
  if (sha256(dest) !== sha) throw Error('Copy verification failed')
  fs.writeFileSync(dest + '.sha256', sha + '  ' + artifactName + '\n')
  console.log(dest + ' (' + fs.statSync(dest).size + ' bytes)\nSHA256 ' + sha)
  console.log('Playback test: node tests/ux/music-player-portable.e2e.mjs "' + dest + '" "' + path.join(media, 'ffmpeg.exe') + '"')
}
portablePlayer().catch(error => { console.error(error); process.exitCode = 1 })
