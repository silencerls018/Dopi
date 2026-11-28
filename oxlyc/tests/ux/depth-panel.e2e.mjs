import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const browser = await chromium.launch({ headless: true, channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 420, height: 500 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${process.env.OXLYC_TEST_URL || 'http://127.0.0.1:5193'}/tests/ux/depth-panel.fixture.html`)
  await page.getByRole('button', { name: '生成深度视频', exact: true }).waitFor()
  assert.equal(await page.getByLabel(/输出长边/).inputValue(), '720')
  assert.equal(await page.getByLabel(/帧率/).inputValue(), '12')
  assert.equal(await page.getByLabel(/保留原视频声音/).isChecked(), false)
  await page.getByLabel(/输入尺寸/).selectOption('700')
  await page.getByLabel(/输出长边/).selectOption('1920')
  await page.getByLabel(/帧率/).selectOption('30')
  await page.getByLabel(/保留原视频声音/).check()
  await page.getByRole('button', { name: '重置', exact: true }).click()
  assert.equal(await page.getByLabel(/输入尺寸/).inputValue(), '392')
  assert.equal(await page.getByLabel(/输出长边/).inputValue(), '720')
  assert.equal(await page.getByLabel(/帧率/).inputValue(), '12')
  assert.equal(await page.getByLabel(/保留原视频声音/).isChecked(), false)
  await page.getByLabel(/色彩模式/).selectOption('inferno')
  assert.equal(await page.getByLabel(/深度方向/).isDisabled(), true)
  await page.getByRole('button', { name: '重置', exact: true }).click()
  const panel = page.getByRole('complementary')
  const box = await panel.boundingBox()
  assert.ok(box && box.height < 420)
  assert.equal(await panel.getByText('本地计算资源提醒').count(), 0)
  assert.deepEqual(errors, [])
  fs.mkdirSync('.artifacts/motion-depth-audit', { recursive: true })
  await panel.screenshot({ path: '.artifacts/motion-depth-audit/depth-panel-after.png' })
  console.log(JSON.stringify({ box, errors, reset: 'passed', colorDirection: 'passed' }))
} finally {
  await browser.close()
}
