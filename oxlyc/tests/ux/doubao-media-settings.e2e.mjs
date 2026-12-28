/* global document, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'doubao-media-settings', async (page, { base, output }) => {
  await page.goto(`${base}/?ai=1&theme=dark`)
  const select = name => page.getByRole('tab', { name, exact: true }).click()
  const panel = page.locator('[data-canvas-agent-panel="doubao"]')
  const card = page.locator('.account-provider-details').filter({ has: panel })
  const toggles = panel.getByRole('switch', { includeHidden: true })
  const toggle = async index => panel.locator(`label[for="${await toggles.nth(index).getAttribute('id')}"]`).click()
  const waitProjectChat = checked => page.waitForFunction(checked => {
    const input = document.querySelector('[data-native-media="doubao"] input[aria-label="按项目复用豆包对话"]')
    return input && !input.disabled && input.checked === checked
  }, checked)
  const waitSwitches = (image, video, available) => page.waitForFunction(([image, video, available]) => {
    const controls = document.querySelectorAll('[data-native-media="doubao"] input')
    return controls.length === 3 && [image, video].every((checked, i) =>
      controls[i].checked === checked && controls[i].disabled === (!checked && !available))
  }, [image, video, available])
  await page.getByRole('tab', { name: '豆包', exact: true }).waitFor()
  await page.evaluate(() => {
    const desktop = window.oxlycDesktop
    const enabled = { image: false, video: false }
    const models = {
      image: ['Seedream 5.5', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0'],
      video: ['Seedance 2.0 Fast', 'Seedance 2.0 Mini'],
    }
    const locked = { image: ['Seedream 5.0 Pro'], video: ['Seedance 2.5', 'Seedance 2.5 Flash', 'Seedance 2.0'] }
    const status = async provider => {
      window.canvasAgentFixture.calls.push({ action: 'media', agent: provider })
      const available = provider === 'doubao' && window.canvasAgentFixture.signedIn.has('doubao')
      return { provider, capabilities: Object.entries(enabled).map(([kind, value]) => ({
        kind, enabled: value, available, models: available ? models[kind].map(name => ({ id: name, name })) : [],
        lockedModels: available ? locked[kind] : [],
      })) }
    }
    desktop.nativeMedia = { status, setEnabled: async (provider, kind, value) => {
      enabled[kind] = value
      return status(provider)
    } }
    let projectChat = true
    window.canvasAgentFixture.chatWrites = []
    desktop.nativeMedia.doubaoProjectChat = async value => {
      if (window.canvasAgentFixture.failChat || (window.canvasAgentFixture.badChatPreference && value === undefined)) {
        throw new Error('offline fixture error')
      }
      if (value !== undefined) {
        projectChat = value
        window.canvasAgentFixture.badChatPreference = false
        window.canvasAgentFixture.chatWrites.push(value)
      }
      return projectChat
    }
    desktop.modelCatalog.listVendorsAsync = async () => Object.entries(enabled).map(([kind, value]) => ({ key: 'doubao-native-' + kind, enabled: value }))
    desktop.modelCatalog.listModelsAsync = async ({ vendorKey }) => vendorKey === 'doubao-native-image' ? [
      { vendorKey, enabled: true, meta: { nativeMedia: { id: 'seedream-4.5', name: 'Seedream 4.5' } } },
      { vendorKey, enabled: false, meta: { nativeMedia: { id: 'seedream-4.0', name: 'Seedream 4.0' } } },
    ] : []
  })
  await select('豆包')
  await waitSwitches(false, false, false)
  await waitProjectChat(true)
  await panel.getByText(/每个项目使用独立对话。图片和视频共用同一对话/).waitFor()
  await panel.getByText('Seedream 4.5', { exact: true }).waitFor()
  assert.equal(await panel.getByText('Seedream 4.0', { exact: true }).count(), 0)
  assert.equal(await panel.getByText('Seedance 2.0 Fast', { exact: true }).count(), 0)
  await card.screenshot({ path: path.join(output, 'doubao-media-before-login.png'), animations: 'disabled' })
  await page.evaluate(() => { window.canvasAgentFixture.failChat = true })
  await toggle(2)
  await panel.getByText(/未能保存对话设置/).waitFor()
  await waitProjectChat(true)
  await page.evaluate(() => { window.canvasAgentFixture.failChat = false })
  await panel.getByRole('button', { name: '重试', exact: true }).click()
  await waitProjectChat(false)
  await panel.getByText(/每次生成图片或视频都会新建豆包对话/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.canvasAgentFixture.chatWrites), [false])
  assert.equal(await page.evaluate(() => window.canvasAgentFixture.calls.filter(call => call.action === 'media').length), 0)
  await panel.getByRole('button', { name: '打开豆包并连接' }).click()
  await waitSwitches(false, false, true)
  await waitProjectChat(false)
  await toggle(0)
  await waitSwitches(true, false, true)
  await toggle(1)
  await waitSwitches(true, true, true)
  for (const name of ['Seedream 5.5', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0', 'Seedance 2.0 Fast', 'Seedance 2.0 Mini']) {
    assert.equal(await panel.getByText(name, { exact: true }).count(), 1)
  }
  const lockedModels = panel.getByText('需升级', { exact: true }).locator('..')
  assert.equal(await lockedModels.count(), 2)
  assert.match(await lockedModels.first().textContent(), /Seedream 5\.0 Pro/)
  assert.match(await lockedModels.last().textContent(), /Seedance 2\.5 Flash/)
  const probes = await page.evaluate(() => window.canvasAgentFixture.calls.filter(call => call.action === 'media').length)
  await toggle(2)
  await waitProjectChat(true)
  await waitSwitches(true, true, true)
  assert.equal(await page.evaluate(() => window.canvasAgentFixture.calls.filter(call => call.action === 'media').length), probes)
  assert.deepEqual(await page.evaluate(() => window.canvasAgentFixture.chatWrites), [false, true])
  await card.screenshot({ path: path.join(output, 'doubao-media-dark.png'), animations: 'disabled' })
  // Render the last known switches while the desktop stalls. The older menu
  // response must not undo a local turn-off, even if it captured enabled=true.
  await page.evaluate(() => {
    const api = window.oxlycDesktop.nativeMedia
    const saved = api.status
    api.status = async (provider, force) => {
      const earlier = await saved(provider)
      if (force) await new Promise(resolve => {
        window.canvasAgentFixture.releaseMenu = () => { api.status = saved; resolve() }
      })
      return earlier
    }
  })
  await panel.getByRole('button', { name: '刷新连接' }).click()
  await page.waitForFunction(() => !!window.canvasAgentFixture.releaseMenu)
  await waitSwitches(true, true, false)
  await toggle(0)
  await waitSwitches(false, true, false)
  await page.evaluate(() => window.canvasAgentFixture.releaseMenu())
  await waitSwitches(false, true, true)
  await toggle(0)
  await waitSwitches(true, true, true)
  await select('豆包官方 CLI')
  assert.equal(await page.locator('[data-native-media="doubao"]').count(), 0)
  await page.evaluate(() => { window.canvasAgentFixture.failChat = true })
  await select('豆包')
  await waitSwitches(true, true, true)
  await panel.getByText(/暂时无法读取对话设置/).waitFor()
  assert.equal(await toggles.nth(2).isDisabled(), true)
  await page.evaluate(() => { window.canvasAgentFixture.failChat = false })
  await panel.getByRole('button', { name: '重试', exact: true }).click()
  await waitProjectChat(true)
  assert.deepEqual(await page.evaluate(() => window.canvasAgentFixture.chatWrites), [false, true])
  await page.evaluate(() => window.canvasAgentFixture.signedIn.delete('doubao'))
  await panel.getByRole('button', { name: '刷新连接' }).click()
  await panel.locator('[data-state="needLogin"]').waitFor()
  await waitSwitches(true, true, false)
  await panel.getByText('需升级', { exact: true }).first().waitFor({ state: 'detached' })
  assert.equal(await panel.getByText('Seedream 5.5', { exact: true }).count(), 0)
  await toggle(0)
  await waitSwitches(false, true, false)
  await toggle(1)
  await waitSwitches(false, false, false)
  await select('豆包官方 CLI')
  await page.evaluate(() => { window.canvasAgentFixture.badChatPreference = true })
  await select('豆包')
  await panel.getByRole('button', { name: '恢复默认（开启）' }).click()
  await waitProjectChat(true)
  assert.deepEqual(await page.evaluate(() => window.canvasAgentFixture.chatWrites), [false, true, true])
})
