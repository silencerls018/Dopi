// node tests/ux/canvas-pet-agent.e2e.mjs
/* global window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-agent', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  const panel = page.locator('[data-pet-chat]')
  const trigger = panel.locator('[data-pet-agent]')
  const menu = panel.locator('[data-pet-picker]')
  const input = panel.getByRole('textbox', { name: '画布助手输入' })
  const model = panel.getByRole('combobox', { name: '本机对话模型' })
  const button = name => panel.getByRole('button', { name, exact: true })
  const logos = new Map()
  const checkAgent = async name => {
    await trigger.locator('strong').filter({ hasText: name }).waitFor()
    assert.equal(await trigger.locator('strong').innerText(), name)
    assert.match(await trigger.getAttribute('aria-label'), /^选择智能体/)
    const matches = await trigger.locator('img').evaluate(async (img, src) => {
      await img.decode()
      const rect = img.getBoundingClientRect()
      return img.currentSrc === src && img.naturalWidth > 0 && rect.width > 0 && rect.height > 0
    }, logos.get(name))
    assert.ok(matches, `Visible logo must match the ${name} picker item`)
  }
  const choose = async name => {
    await trigger.click()
    await menu.getByRole('button', { name, exact: true }).click()
    await menu.waitFor({ state: 'hidden' })
    await checkAgent(name)
  }
  for (const theme of ['dark', 'light']) {
    await page.goto(base + '?theme=' + theme)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    // Model verification succeeds only after the matching login request.
    await page.evaluate(() => {
      const api = window.oxlycDesktop.nativeCanvas
      const models = api.models
      let authorized = false
      api.installClient = async () => { throw new Error('Unexpected installation') }
      api.login = async agent => {
        authorized = agent === 'gemini'
        return { ok: authorized }
      }
      window.petTest.geminiChecks = 0
      api.models = async (agent, force) => {
        if (agent !== 'gemini' || authorized) return models(agent, force)
        window.petTest.geminiChecks++
        return { installed: true, loggedIn: false, models: [], message: 'Antigravity 尚未登录。在终端运行一次 agy 完成登录后刷新。' }
      }
    })
    await page.locator('[data-canvas-pet]').dblclick()
    const capture = async name => {
      await page.mouse.move(18, 84)
      await panel.screenshot({ path: path.join(output, theme + '-' + name + '.png') })
    }
    await panel.locator('select[aria-label="Hermes 对话模型"]:enabled').waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await panel.getByRole('button', { name: /^(画一张插画|拆成三个镜头|吐槽一下画布)$/ }).count(), 0)
    assert.equal(await panel.locator('.pet-dialog__ideas').count(), 0, 'An empty chat must not reserve a row for ideas')
    const inputTop = () => input.evaluate(el => el.getBoundingClientRect().top - el.closest('[data-pet-chat]').getBoundingClientRect().top)
    const beforeTyping = await inputTop()
    await input.fill('Hermes 草稿')
    assert.equal(await inputTop(), beforeTyping, 'Typing should not displace the input')
    await button('Skill').click()
    const skills = page.getByRole('dialog', { name: '选择 Skill', exact: true })
    await skills.getByText('还没有 Skill', { exact: true }).waitFor()
    assert.equal(await skills.getByRole('searchbox').count(), 0)
    const box = await skills.boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, JSON.stringify(box))
    await input.click({ trial: true })
    await page.keyboard.press('Escape')
    await skills.waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), 'Hermes 草稿')
    await trigger.click()
    await menu.waitFor()
    const entries = await menu.locator('button[aria-pressed]').evaluateAll(items => Promise.all(items.map(async item => {
      const img = item.querySelector('img')
      await img.decode()
      return [item.getAttribute('aria-label') || item.innerText.trim(), img.currentSrc]
    })))
    logos.clear()
    for (const [name, src] of entries) logos.set(name, src)
    assert.ok(entries.every(([, src]) => src && !/^https?:/.test(src)), 'Every agent has a bundled mark')
    assert.equal(new Set(['Hermes', 'Gemini', 'Codex'].map(name => logos.get(name))).size, 3)
    await capture('agents')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await trigger.evaluate(el => el.ownerDocument.activeElement === el))
    await checkAgent('Hermes')
    await choose('Gemini')
    const summary = panel.locator('details summary').filter({ hasText: 'Antigravity 尚未登录' })
    await summary.waitFor()
    assert.equal(await input.inputValue(), '')
    const draft = '帮我整理画布里的文字'
    await input.fill(draft)
    assert.equal(await button('发送').isDisabled(), true)
    assert.equal(await model.isVisible(), false)
    assert.equal(await panel.getByText('今天想一起做点什么？').isVisible(), false)
    assert.equal(await summary.evaluate(el => el.closest('details').open), false)
    await capture('sign-in')
    await summary.click()
    assert.match(await summary.evaluate(el => el.closest('details').innerText), /agy/)
    await summary.click()
    // Login refreshes the model list automatically and removes the setup actions.
    const beforeCheck = await page.evaluate(() => window.petTest.geminiChecks)
    await button('验证连接').click()
    await page.waitForFunction(count => window.petTest.geminiChecks > count, beforeCheck)
    assert.ok(await button('发送').isDisabled())
    assert.equal(await input.inputValue(), draft)
    await button('登录').click()
    await model.waitFor()
    await button('验证连接').waitFor({ state: 'hidden' })
    assert.equal(await model.inputValue(), 'local-test')
    assert.equal(await button('发送').isEnabled(), true)
    assert.equal(await input.inputValue(), draft)
    await capture('ready')
    await choose('Codex')
    await panel.locator('select[aria-label="本机对话模型"]:enabled').waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await panel.locator('.pet-dialog__ideas').count(), 0)
    await choose('Gemini')
    assert.equal(await input.inputValue(), draft)
    await choose('Hermes')
    assert.equal(await input.inputValue(), 'Hermes 草稿')
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  }
  console.log('PASS pet agent logos, login details, verification and isolated drafts in light and dark themes')
})
