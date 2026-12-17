import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/music-settings.fixture.tsx', 'elevenlabs-settings', async (page, { base, output }) => {
  await page.goto(base)
  await page.getByText('模型与音色', { exact: true }).click()
  await page.getByRole('button', { name: '刷新模型与音色', exact: true }).click()
  await page.getByText('已刷新 2 个模型、3 个音色。', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'ElevenLabs 音乐生成版本', exact: true }).click()
  await page.getByRole('option', { name: 'music_v4', exact: true }).click()
  await page.getByRole('button', { name: '保存音乐设置', exact: true }).click()
  assert.equal(await page.evaluate(() => window.musicSettingsAudit.saves.at(-1).musicModel), 'music_v4')
  assert.equal(await page.evaluate(() => window.musicSettingsAudit.clones.length), 0)
  await page.getByText('上传样本，创建克隆音色', { exact: true }).click()
  await page.getByLabel('音色名称', { exact: true }).fill('我的旁白')
  await page.getByLabel('声音样本', { exact: true }).setInputFiles({ name: 'sample.wav', mimeType: 'audio/wav', buffer: Buffer.from('RIFF-test-audio') })
  await page.getByLabel('我有权克隆该声音，并同意将样本上传至 ElevenLabs', { exact: true }).check()
  await page.getByRole('button', { name: '仍然上传并创建音色', exact: true }).click()
  await page.getByText('音色已创建，需要先到 ElevenLabs 官网完成声音验证。', { exact: true }).waitFor()
  const clone = await page.evaluate(() => ({ count: window.musicSettingsAudit.clones.length, name: window.musicSettingsAudit.clones[0].name, bytes: window.musicSettingsAudit.clones[0].samples[0].bytes.byteLength }))
  assert.deepEqual(clone, { count: 1, name: '我的旁白', bytes: 15 })
  assert.equal(await page.getByRole('button', { name: '音色已创建', exact: true }).isDisabled(), true)
  await page.setViewportSize({ width: 520, height: 900 })
  assert.equal(await page.getByRole('tabpanel').evaluate(el => el.scrollWidth > el.clientWidth), false)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.screenshot({ path: path.join(output, 'refresh-and-clone.png'), fullPage: true })
  console.log('PASS: remote version refresh, one explicit clone upload, verification status, no repeat upload, narrow layout')
})
