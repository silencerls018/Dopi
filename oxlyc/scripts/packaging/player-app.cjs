const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { assertClean, inspectContent, inspectTree } = require('./privacy-policy.cjs')
const builderRequire = createRequire(createRequire(require.resolve('electron-builder')).resolve('app-builder-lib'))
const asar = builderRequire('@electron/asar')
const root = path.resolve(__dirname, '../..')
const workspace = path.join(root, '.artifacts/portable-player')
const release = path.join(root, 'release/player')
const version = '1.0.0'
const productName = 'Dopi Player'
const appId = 'com.dopi.audio-player'
const files = [
  'commands.js', 'file-actions.js', 'file-clipboard.js', 'file-manager.js', 'file-menu.js',
  'folder-actions.js', 'folder-attributes.js', 'library.js', 'player-icon.ico', 'player-icon.png',
  'player-icon.svg', 'preload.js', 'process.js', 'shortcut.js', 'standalone.js', 'windows-shell-menu.js',
  'ui/app.js', 'ui/audio-range.mjs', 'ui/browser.js', 'ui/file-controls.js', 'ui/folder-tree.js',
  'ui/index.html', 'ui/labels.js', 'ui/lightTide.mjs', 'ui/media-session.mjs', 'ui/signal.js',
  'ui/strip.mjs', 'ui/style.css',
]

function stagePlayer(dir) {
  const source = path.join(root, 'resources/music-workbench/local-player')
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true })
  for (const file of files) {
    const input = path.join(source, file)
    if (!fs.lstatSync(input).isFile()) throw Error('Missing player resource ' + file)
    fs.copyFileSync(input, path.join(dir, file))
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'dopi-player', productName, version, main: 'standalone.js',
    private: true, author: 'Dopi', description: 'Standalone local audio player',
  }, null, 2))
  assertClean(inspectTree(dir))
}

function auditPlayer(archive, dir) {
  const names = asar.listPackage(archive).map(name => name.replaceAll('\\', '/').replace(/^\//, ''))
  const expected = [...files, 'package.json', 'ui'].sort()
  if (JSON.stringify(names.sort()) !== JSON.stringify(expected)) throw Error('Unexpected app.asar inventory ' + names)
  for (const name of [...files, 'package.json']) {
    const bytes = asar.extractFile(archive, name)
    assertClean(inspectContent(name, bytes))
    const original = fs.readFileSync(path.join(dir, name))
    if (name === 'package.json') {
      const meta = JSON.parse(bytes)
      if (meta.main !== 'standalone.js' || meta.version !== version || meta.dependencies) throw Error('Invalid entry')
    } else if (!original.equals(bytes)) throw Error('Changed player resource ' + name)
  }
  console.log('Verified standalone app.asar (' + (names.length - 1) + ' files)')
}

async function buildArchive(stage) {
  const dir = path.join(stage, 'app')
  const archive = path.join(stage, 'app.asar')
  stagePlayer(dir)
  await asar.createPackage(dir, archive)
  auditPlayer(archive, dir)
  console.log(archive)
}

if (require.main === module) {
  fs.mkdirSync(workspace, { recursive: true })
  buildArchive(fs.mkdtempSync(path.join(workspace, 'app-'))).catch(error => { console.error(error); process.exitCode = 1 })
}

module.exports = { workspace, release, version, productName, appId, stagePlayer, auditPlayer }
