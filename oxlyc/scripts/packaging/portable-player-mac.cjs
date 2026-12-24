// The macOS packager consumes the exact same standalone ASAR as Windows.
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { appId, productName, version, stagePlayer, auditPlayer } = require('./player-app.cjs')
const { audioExtensions } = require('../../resources/music-workbench/local-player/library.js')
const { createCanvas, loadImage } = createRequire(require.resolve('pdfjs-dist/package.json'))('@napi-rs/canvas')

function chunk(type, bytes) {
  const header = Buffer.alloc(8)
  header.write(type)
  header.writeUInt32BE(bytes.length + 8, 4)
  return Buffer.concat([header, bytes])
}

async function prepare(stage, archive) {
  const source = path.join(stage, 'source')
  stagePlayer(source)
  auditPlayer(archive, source)
  fs.copyFileSync(archive, path.join(stage, 'app.asar'))
  const svg = fs.readFileSync(path.join(source, 'player-icon.svg'), 'utf8')
  const icons = []
  for (const [type, size] of Object.entries({ icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024 })) {
    const resized = svg.replace(/width="256" height="256"/, 'width="' + size + '" height="' + size + '"')
    const canvas = createCanvas(size, size)
    canvas.getContext('2d').drawImage(await loadImage(Buffer.from(resized)), 0, 0, size, size)
    icons.push(chunk(type, canvas.toBuffer('image/png')))
  }
  fs.writeFileSync(path.join(stage, 'player.icns'), chunk('icns', Buffer.concat(icons)))
  fs.writeFileSync(path.join(stage, 'metadata.json'), JSON.stringify({ appId, productName, version, audioExtensions }))
}

prepare(...process.argv.slice(2)).catch(error => {
  console.error(error)
  process.exitCode = 1
})
