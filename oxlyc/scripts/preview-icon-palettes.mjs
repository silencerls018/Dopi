import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const output = path.join(root, '.artifacts/brand/palettes')
await fs.mkdir(output, { recursive: true })
const source = await fs.readFile(path.join(root, 'public/oxlyc-logo.svg'), 'utf8')
const palettes = [
  { name: '01-periwinkle', background: '#121315', foreground: '#6685FF' },
  { name: '02-ivory', background: '#EEECE5', foreground: '#272B32' },
  { name: '03-coral', background: '#18191C', foreground: '#FF726A' },
  { name: '04-cobalt', background: '#4265EB', foreground: '#F7F5F0' },
]
let browser
try {
  browser = await chromium.launch({ headless: true })
} catch (error) {
  if (process.platform !== 'win32') throw error
  browser = await chromium.launch({ channel: 'msedge', headless: true })
}
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 1 })
  const drawings = []
  for (const palette of palettes) {
    const svg = source.replace('#121315', palette.background).replace('#6685FF', palette.foreground)
    drawings.push(svg)
    await fs.writeFile(path.join(output, `${palette.name}.svg`), svg)
  }
  // No lettering, labels or secondary wordmarks: compare only the selected mark.
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;padding:40px;background:#D9DADF;display:grid;grid-template-columns:1fr 1fr;gap:32px}svg{display:block;width:444px;height:444px}</style>${drawings.join('')}`)
  await page.screenshot({ path: path.join(output, 'palette-comparison.png') })
  await fs.writeFile(path.join(output, 'palettes.json'), JSON.stringify(palettes, null, 2))
  console.log('Saved four vector palettes and a text-free comparison.')
} finally {
  await browser.close()
}
