import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// The public SVG is the single source for in-app and operating-system icons.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = await fs.readFile(path.join(root, 'public/oxlyc-logo.svg'), 'utf8')
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024]
let browser
try {
  browser = await chromium.launch({ headless: true })
} catch (error) {
  if (process.platform !== 'win32') throw error
  browser = await chromium.launch({ channel: 'msedge', headless: true })
}

function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(([size, png], index) => {
    const entry = 6 + index * 16
    header[entry] = header[entry + 1] = size === 256 ? 0 : size
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(([, png]) => png)])
}

function icns(images) {
  const types = { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' }
  const chunks = Object.entries(types).map(([size, type]) => {
    const png = images.get(Number(size))
    const header = Buffer.alloc(8)
    header.write(type)
    header.writeUInt32BE(png.length + 8, 4)
    return Buffer.concat([header, png])
  })
  const header = Buffer.alloc(8)
  header.write('icns')
  header.writeUInt32BE(8 + chunks.reduce((length, chunk) => length + chunk.length, 0), 4)
  return Buffer.concat([header, ...chunks])
}

async function generate() {
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  const player = 'resources/music-workbench/local-player/player-icon'
  const playerOnly = process.argv.includes('--local-player')
  const tools = [player, 'resources/music-workbench/src/music-icon', 'resources/window-icons/cthink', 'resources/window-icons/comfyui', 'resources/window-icons/drama-library']
  for (const name of playerOnly ? [player] : tools) {
    const toolSource = await fs.readFile(path.join(root, `${name}.svg`), 'utf8')
    const toolImages = []
    for (const size of sizes.filter(size => size <= 256)) {
      await page.setViewportSize({ width: size, height: size })
      await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${toolSource}`)
      toolImages.push([size, await page.screenshot({ omitBackground: true })])
    }
    await fs.writeFile(path.join(root, `${name}.ico`), ico(toolImages))
    await fs.writeFile(path.join(root, `${name}.png`), toolImages.at(-1)[1])
  }
  if (playerOnly) return
  const images = new Map()
  for (const size of sizes) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${source}`)
    images.set(size, await page.screenshot({ omitBackground: true }))
  }
  await fs.writeFile(path.join(root, 'build/icon.png'), images.get(1024))
  await fs.writeFile(path.join(root, 'build/icon.ico'), ico([...images].filter(([size]) => size <= 256)))
  await fs.writeFile(path.join(root, 'build/icon.icns'), icns(images))
  await fs.writeFile(path.join(root, 'public/oxlyc-app-icon.png'), images.get(256))

  const previewDir = path.join(root, '.artifacts/brand')
  await fs.mkdir(previewDir, { recursive: true })
  const uri = (size) => `data:image/png;base64,${images.get(size).toString('base64')}`
  const samples = [16, 24, 32, 48].map(size => `<div class="sample"><img width="${size}" height="${size}" src="${uri(size)}"><span>${size} px</span></div>`).join('')
  await page.setViewportSize({ width: 1000, height: 660 })
  await page.setContent(`<style>
    *{box-sizing:border-box}body{margin:0;background:#f1f3f7;color:#172133;font:15px 'Segoe UI',sans-serif;padding:40px}
    h1{font-size:28px;margin:0 0 8px}p{color:#657086;margin:0 0 28px}
    .grid{display:grid;grid-template-columns:360px 1fr;gap:24px}.hero{height:460px;background:white;border-radius:24px;display:flex;align-items:center;justify-content:center}
    .panel{border-radius:20px;padding:24px;margin-bottom:16px;background:white}.dark{background:#202938;color:#eff5ff}.label{font-size:12px;letter-spacing:2px;opacity:.65;margin-bottom:20px}
    .sizes{display:flex;align-items:center;gap:28px}.sample{display:flex;flex-direction:column;align-items:center;gap:10px}.sample span{font-size:11px;opacity:.6}
    .desktop{display:flex;gap:30px;align-items:center}.desktop div{text-align:center;font-size:12px}.desktop img{display:block;margin-bottom:6px}
    </style><h1>Dopi / 像素字母标</h1><p>三块像素 L · 独立方形图标</p><div class="grid"><div class="hero"><img width="256" height="256" src="${uri(256)}"></div><div>
    <div class="panel"><div class="label">任务栏 / 浅色</div><div class="sizes">${samples}</div></div>
    <div class="panel dark"><div class="label">任务栏 / 深色</div><div class="sizes">${samples}</div></div>
    <div class="panel"><div class="label">桌面快捷方式</div><div class="desktop">${[48,64].map(size => `<div><img width="${size}" height="${size}" src="${uri(size)}">Dopi</div>`).join('')}</div></div></div></div>`)
  await page.screenshot({ path: path.join(previewDir, 'icon-preview.png') })
  console.log(`Generated PNG, ICO (${sizes.filter(size => size <= 256).join(', ')} px), ICNS and preview.`)
}

try {
  await generate()
} finally {
  await browser.close()
}
