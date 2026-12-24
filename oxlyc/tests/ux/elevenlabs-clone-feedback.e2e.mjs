import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/elevenlabs-canvas.fixture.tsx', 'elevenlabs-clone-feedback', async (page, { base, output }) => {
  await page.goto(`${base}?feedback`)
  const form = page.locator('.voice-clone-form')
  await form.getByText(/1 个样本 · 5.0 秒/).waitFor()
  await form.getByLabel('音色名称', { exact: true }).fill('我的旁白')
  await page.evaluate(() => {
    window.elevenCanvas.audit.hold = true
    window.elevenCanvas.audit.error = "Error invoking remote method 'oxlyc:music:voice-create': Error: ElevenLabs 音色名额已满（10 / 10）。本次未上传样本。请先到官网管理已有音色或调整套餐，再创建。"
  })
  await page.locator('[data-inline-generate]').click()
  await form.getByText('正在读取样本、检查账号并创建音色，请勿重复提交…', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-inline-generate]').isDisabled(), true)
  await page.waitForFunction(() => window.elevenCanvas.audit.clones.length === 1)
  await page.screenshot({ path: path.join(output, 'creating.png') })
  await page.evaluate(() => window.elevenCanvas.audit.release())
  await form.getByRole('alert').filter({ hasText: '音色名额已满（10 / 10）' }).waitFor()
  assert.equal((await form.textContent()).includes('Error invoking remote method'), false)
  assert.equal(await form.getByRole('link', { name: '到 ElevenLabs 官网检查音色与账号' }).isVisible(), true)
  await page.screenshot({ path: path.join(output, 'quota-error.png') })
  await page.getByRole('button', { name: '已有音色', exact: true }).click()
  await page.locator('.mantine-Notification-root').filter({ hasText: '音色名额已满' }).waitFor()
  await page.getByRole('button', { name: '克隆声音', exact: true }).click()
  await form.getByLabel('音色名称', { exact: true }).fill('我的旁白')
  await page.evaluate(() => {
    window.elevenCanvas.audit.hold = false
    window.elevenCanvas.audit.error = "Error invoking remote method 'oxlyc:music:voice-create': Error: ElevenLabs HTTP 401（unauthorized）：当前密钥缺少音色写入权限（voices_write）。在 ElevenLabs 的 API Keys 中找到这把密钥，点「…」→ Edit，将 Voices 设为 Write，保存后重试。"
  })
  await page.locator('[data-inline-generate]').click()
  await form.getByRole('alert').filter({hasText:'voices_write'}).waitFor()
  const manage = form.getByRole('link', {name:'前往 ElevenLabs 管理密钥权限'})
  assert.equal(await manage.getAttribute('href'), 'https://elevenlabs.io/app/developers/api-keys')
  assert.equal(await form.getByLabel('音色名称', { exact:true }).inputValue(), '我的旁白')
  assert.equal(await page.evaluate(() => window.elevenCanvas.audit.runs.length), 0)
  await manage.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'permission-error.png'), fullPage: true })
  await page.evaluate(() => { window.elevenCanvas.audit.hold = false; window.elevenCanvas.audit.error = '' })
  await page.locator('[data-inline-generate]').click()
  await page.getByText('音色「我的旁白」已创建，可在音色列表中使用。', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.elevenCanvas.audit.clones.length), 3)
  await page.locator('.mantine-Notification-root').filter({ hasText: '音色「我的旁白」已创建。' }).waitFor()
  console.log('PASS: visible prerequisites, immediate busy feedback, actionable quota error, no IPC wrapper, toast survives collapse, explicit retry and success')
})
