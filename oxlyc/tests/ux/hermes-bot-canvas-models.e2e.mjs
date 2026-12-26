import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'
import { parse } from 'yaml'
import { botComposer, botModelCatalog, enterBotProject, liveBotLaunchOptions, waitForBotWebapp } from './helpers/hermesBotWebapp.mjs'

// Both loopback servers only advertise "fixture" and reject POSTs. The new
// model IDs can only reach Hermes through the canvas settings saved below.
const profiles = ['default', 'film-director']
const models = ['canvas-fixture-large', 'canvas-fixture-small']
fs.mkdirSync(path.resolve('.tmp'), { recursive: true })
const output = fs.mkdtempSync(path.resolve('.tmp/bot-canvas-models-'))
const projectDir = path.join(output, 'project')
const original = await botModelCatalog()
const added = await botModelCatalog()

async function readOptions(app, profile) {
  // Ask Hermes directly. The legacy Dopi catalog-models IPC merges its own
  // canvas rows, so it could pass even if no native profile received them.
  const { file, current, matches } = await app.evaluate(async ({ app }, { dir, profile, models }) => {
    const req = process.mainModule.require.bind(process.mainModule)
    const load = file => req(req('node:path').join(app.getAppPath(), 'dist-electron', file))
    const { projectBotHome, projectBotProfileHome } = load('bots/projectBotHome.js')
    const { hermesRuntimeManager } = load('ai/hermes/runtimeManager.js')
    const result = await hermesRuntimeManager.requestHomeDesktopRpc(
      projectBotHome({ dir }), profile, 'model.options', { profile, explicit_only: true }, 60_000)
    const matches = result.providers.flatMap(row => {
      const ids = (row.models || []).map(item => typeof item === 'string' ? item : item.id)
        .filter(id => models.includes(id)).sort()
      return ids.length ? [{ slug: row.slug, ids }] : []
    })
    return {
      file: req('node:path').join(projectBotProfileHome({ dir }, profile), 'config.yaml'),
      current: { provider: result.provider, model: result.model },
      matches,
    }
  }, { dir: projectDir, profile, models })
  const { model } = parse(fs.readFileSync(file, 'utf8'))
  return { current, saved: { provider: model.provider, model: model.default, url: model.base_url }, matches }
}

let app
try {
  const launch = liveBotLaunchOptions(output, { modelUrl: original.url })
  const wrapper = path.join(output, 'hidden.cjs')
  fs.writeFileSync(wrapper, `
    const { app, BrowserWindow } = require('electron')
    app.setAppPath(process.cwd())
    app.commandLine.appendSwitch('disable-background-timer-throttling')
    BrowserWindow.prototype.show = function () {}
    app.on('browser-window-created', (_, win) => win.hide())
    require(require('node:path').resolve('dist-electron/main.js'))
  `)
  launch.args[0] = wrapper
  app = await _electron.launch(launch)
  const studio = await app.firstWindow()
  await studio.waitForLoadState('domcontentloaded')
  const projectId = await app.evaluate(({ app }, rootPath) => {
    const req = process.mainModule.require.bind(process.mainModule)
    return req(req('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
      .createProject({ name: 'BOT canvas models', rootPath }).id
  }, projectDir)
  const button = await enterBotProject(studio, projectId)
  await button.click()
  await botComposer(await waitForBotWebapp(app, studio, projectId))
  const gatewayPid = () => JSON.parse(fs.readFileSync(
    path.join(projectDir, '.oxlyc/hermes-bots-native/gateway_state.json'), 'utf8')).pid
  const running = gatewayPid()
  assert.ok(running)
  const before = new Map()
  for (const profile of profiles) {
    const state = await readOptions(app, profile)
    assert.ok(state.saved.provider && state.saved.model, profile + ' has a saved default')
    assert.deepEqual(state.matches, [], profile + ' starts without the canvas API')
    before.set(profile, state)
  }

  await button.click()
  await studio.locator('[data-hermes-bot-webapp]').waitFor({ state: 'hidden' })
  await studio.evaluate(async ({ baseUrlHint, models }) => {
    const catalog = window.oxlycDesktop.modelCatalog
    const vendorKey = 'canvas-fixture-api'
    catalog.upsertVendor({ key: vendorKey, name: 'Canvas fixture API', enabled: true,
      providerKind: 'openai-compatible', authType: 'bearer', baseUrlHint })
    for (const modelKey of models) {
      catalog.upsertModel({ vendorKey, modelKey, kind: 'text', labelZh: modelKey, enabled: true })
    }
    await catalog.upsertVendorApiKeyAsync(vendorKey, { apiKey: 'fixture-only-canvas-key', enabled: true })
  }, { baseUrlHint: added.url, models })

  await button.click()
  const web = await waitForBotWebapp(app, studio, projectId)
  await botComposer(web)
  for (const profile of profiles) {
    const deadline = Date.now() + 30_000
    let state = await readOptions(app, profile)
    while (!state.matches.some(row => row.ids.length === models.length) && Date.now() < deadline) {
      await delay(500)
      state = await readOptions(app, profile)
    }
    assert.deepEqual(state.matches.map(row => row.ids), [models], profile + ' lists both models on one provider')
    assert.deepEqual(state.saved, before.get(profile).saved, profile + ' kept its saved default')
    assert.deepEqual(state.current, before.get(profile).current, profile + ' kept its current model')
    console.log('PASS', profile, state.matches[0].slug, 'shows both canvas models without switching the default')
  }
  // The native menu may retain its previous query for one minute. Reopen it
  // as a user would, without changing visibility settings or the live page.
  const pill = web.locator('[data-testid="model-pill"]:visible').first()
  const menu = web.locator('[data-slot="model-catalog-menu"]:visible').first()
  const deadline = Date.now() + 85_000
  let visible = false
  do {
    await pill.click({ timeout: 10_000 })
    await menu.waitFor({ timeout: 12_000 })
    const normalize = value => value.toLowerCase().replace(/[^a-z]/g, '')
    const text = normalize(await menu.innerText())
    visible = models.every(model => text.includes(normalize(model)))
    await web.keyboard.press('Escape')
    if (!visible) await delay(4000)
  } while (!visible && Date.now() < deadline)
  assert.ok(visible, 'the unmodified Hermes picker shows both new canvas models')
  console.log('PASS both canvas models visible in the official picker')
  await studio.evaluate(async models => {
    await window.oxlycDesktop.modelCatalog.setModelsEnabledAsync(
      models.map(modelKey => ({ vendorKey: 'canvas-fixture-api', modelKey, enabled: false })))
  }, models)
  for (const profile of profiles) {
    const state = await readOptions(app, profile)
    assert.deepEqual(state.matches, [], profile + ' drops disabled models')
    assert.deepEqual(state.saved, before.get(profile).saved)
  }
  assert.equal(gatewayPid(), running, 'the original project gateway stayed alive')
  console.log('PASS disabled models removed, project gateway unchanged')
} finally {
  await app?.close()
  original.close()
  added.close()
}
