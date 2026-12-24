import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/music-settings.fixture.tsx', 'eleven-connection', async (page, { base, output }) => {
  const button = name => page.getByRole('button', { name, exact: true })
  const active = name => page.getByRole('button', { name, exact: true, pressed: true }).waitFor()
  const cli = '官方账号 · CLI'
  const key = page.getByLabel('ElevenLabs API Key', { exact: true })
  const calls = () => page.evaluate(() => globalThis.musicSettingsAudit.calls.filter(a => a !== 'status'))
  async function open(newUser) {
    await page.goto(base + (newUser ? '?new-user' : ''))
    await button('关闭').click()
    // Install a mock bridge before mounting the production settings with CLI support.
    await page.evaluate(() => {
      const audit = globalThis.musicSettingsAudit
      const music = globalThis.oxlycDesktop.music
      const { getSettings, setSettings } = music
      const view = { mode: 'api', enabled: true, installed: false, connected: false }
      const project = settings => ({
        ...settings, catalogConnected: view.mode === 'cli' ? view.connected : settings.hasElevenLabsApiKey,
      })
      music.getSettings = async () => project(await getSettings())
      music.setSettings = async value => project(await setSettings(value))
      audit.calls = []
      music.elevenConnection = async action => {
        audit.calls.push(action)
        const hasApiKey = (await getSettings()).hasElevenLabsApiKey
        if (action === 'login') {
          if (audit.pending === 'login') return new Promise(resolve => { audit.finish = () => resolve({ ...view, connected: true, mode: 'cli' }) })
          view.installed = true
          view.connected = true
          view.account = 'Studio · Dopi'
          if (!hasApiKey) view.mode = 'cli'
          if (audit.pending === 'refresh') return new Promise(resolve => { audit.finish = () => resolve({ ...view, message: '音色列表已更新。' }) })
        }
        if (action === 'refresh' && audit.fail) throw new Error("Error invoking remote method 'oxlyc:music:eleven-connection': Error: 请检查网络连接。")
        if (action === 'api' || action === 'cli') view.mode = action
        if (action === 'disconnect') view.connected = false
        return { ...view, hasApiKey }
      }
    })
    await button('重新打开设置').click()
    await button('登录 ElevenLabs').waitFor()
    await page.getByText(/费用和额度按所选账号的套餐计算/).waitFor()
    assert.deepEqual(await calls(), [])
  }
  await open(false)
  await key.fill('unsaved-test-key')
  await page.evaluate(() => { globalThis.musicSettingsAudit.pending = 'login' })
  await button('登录 ElevenLabs').click()
  assert.equal(await button('保存音乐设置').isDisabled(), true)
  await button('取消登录').click()
  await button('登录 ElevenLabs').waitFor()
  await page.evaluate(() => {
    globalThis.musicSettingsAudit.pending = false
    globalThis.musicSettingsAudit.finish()
  })
  await button('登录 ElevenLabs').click()
  await active('API Key')
  assert.equal(await key.inputValue(), 'unsaved-test-key')
  await button(cli).click()
  await active(cli)
  await button('保存音乐设置').click()
  await page.waitForFunction(() => globalThis.musicSettingsAudit.saves.length === 1)
  await active(cli)
  assert.equal(await key.inputValue(), '')
  await page.screenshot({ path: path.join(output, 'dual.png') })
  await page.evaluate(() => { globalThis.musicSettingsAudit.fail = true })
  await button('刷新状态').click()
  await page.getByText('请检查网络连接。', { exact: true }).waitFor()
  await active(cli)
  await button('断开账号').click()
  await page.getByText(/此方式尚未连接/).waitFor()
  await active(cli)
  await page.getByText('模型与音色', { exact: true }).click()
  await page.getByText('接入 ElevenLabs 后可刷新模型和管理音色。', { exact: true }).waitFor()
  await button('API Key').click()
  await button('刷新模型与音色').waitFor()
  assert.deepEqual(await calls(), ['login', 'cancel', 'login', 'cli', 'refresh', 'disconnect', 'api'])
  await open(true)
  assert.equal(await page.getByRole('tabpanel').evaluate(el => el.scrollHeight <= el.clientHeight), true)
  await page.screenshot({ path: path.join(output, 'new-user.png') })
  await page.evaluate(() => { globalThis.musicSettingsAudit.pending = 'refresh' })
  await button('登录 ElevenLabs').click()
  await button('取消登录').click()
  await page.getByText('正在更新连接…').waitFor()
  await page.evaluate(() => globalThis.musicSettingsAudit.finish())
  await page.getByText('音色列表已更新。').waitFor()
  await active(cli)
  await page.getByText('模型与音色', { exact: true }).click()
  await button('刷新模型与音色').waitFor()
  assert.deepEqual(await calls(), ['login', 'cancel'])
  await key.fill('first-api-key')
  await button('保存音乐设置').click()
  await button('API Key').waitFor()
  await active(cli)
  await page.setViewportSize({ width: 520, height: 900 })
  assert.equal(await page.getByRole('tabpanel').evaluate(el => el.scrollWidth > el.clientWidth), false)
  await page.screenshot({ path: path.join(output, 'narrow.png') })
  console.log('PASS: CLI sign-in, cancellation, key preservation, explicit channel switch, verification errors and disconnect')
})
