import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'

const output = '.artifacts/brand/layout'
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined, headless: true })
const reports = []
try {
  for (const scale of [1, 1.25, 1.5, 2]) {
    for (const locale of ['zh-CN', 'en']) {
    console.log(`Checking ${locale} at ${scale}x`)
    const page = await browser.newPage({ viewport: { width: 900, height: 680 }, deviceScaleFactor: scale })
    await page.goto(`${process.env.OXLYC_TEST_RENDERER_URL || 'http://127.0.0.1:5347'}/tests/ux/brand-layout.fixture.html?locale=${locale}`)
    await page.locator('[data-brand-case]').last().waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(() => [...document.querySelectorAll('.oxlyc-logo-mark')].every(image => image.complete && image.naturalWidth > 0))
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.setAttribute('data-mantine-color-scheme', theme), theme)
      const rows = await page.locator('[data-brand-case]').evaluateAll(elements => elements.map(element => {
        const icon = element.querySelector('.oxlyc-logo-mark').getBoundingClientRect()
        const word = element.querySelector('.oxlyc-wordmark').getBoundingClientRect()
        const suffix = element.querySelector('.oxlyc-ai-label__suffix, .oxlyc-library-heading__suffix')?.getBoundingClientRect()
        const center = rect => rect.y + rect.height / 2
        return { name: element.getAttribute('data-brand-case'), width: icon.width, height: icon.height,
          centerDelta: Math.abs(center(icon) - center(word)), gap: word.x - icon.right,
          suffixDelta: suffix ? Math.abs(center(word) - center(suffix)) : 0 }
      }))
      reports.push({ scale, locale, theme, rows })
      if (scale === 1) await page.screenshot({ path: `${output}/${process.env.OXLYC_BRAND_AUDIT_PHASE || 'after'}-${theme}-${locale}.png` })
    }
    await page.close()
    }
  }
  await fs.writeFile(`${output}/${process.env.OXLYC_BRAND_AUDIT_PHASE || 'after'}.json`, JSON.stringify(reports, null, 2))
  console.log(JSON.stringify(reports[0].rows))
  if (!process.env.OXLYC_BRAND_AUDIT_PHASE) for (const report of reports) for (const row of report.rows) {
    assert.equal(row.width, row.height, `${row.name}: icon stretched`)
    assert.ok(row.centerDelta <= 0.5, `${row.name}: icon/wordmark misaligned by ${row.centerDelta}px`)
    assert.ok(row.suffixDelta <= 0.5, `${row.name}: suffix misaligned by ${row.suffixDelta}px`)
    assert.ok(row.gap >= 6 && row.gap <= 12, `${row.name}: unexpected gap ${row.gap}px`)
  }
} finally {
  await browser.close()
}
