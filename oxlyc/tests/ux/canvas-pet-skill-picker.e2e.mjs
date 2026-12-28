// node tests/ux/canvas-pet-skill-picker.e2e.mjs
/* global document, location, window */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-skill-picker', async (page, { base }) => {
  page.setDefaultTimeout(8000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    const width = Number(new URLSearchParams(location.search).get('width'))
    const key = 'oxlyc.pet-dialog-size.v1'
    if (width === 390) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify({ width, height: width === 272 ? 150 : 420 }))
  })
  const chat = page.locator('[data-pet-chat]')
  const draft = chat.getByRole('textbox', { name: '画布助手输入' })
  const trigger = chat.getByRole('button', { name: 'Skill', exact: true })
  const menu = page.getByRole('dialog', { name: '选择 Skill', exact: true })
  const search = menu.getByRole('searchbox', { name: '搜索 Skill' })
  const options = menu.getByRole('radio')
  const text = '保留这段分镜草稿'

  // A trial click alone could silently scroll a clipped control into view.
  const reachable = async (control, info) => {
    assert.ok(await control.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), info)
    await control.click({ trial: true })
  }

  for (const theme of ['dark', 'light']) for (const [width, count] of [[390, 50], [272, 50], [600, 50], [600, 1], [272, 1]]) {
    await page.goto(base + '?theme=' + theme + '&width=' + width)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await page.evaluate(count => {
      window.oxlycDesktop.nativeCanvas.skills = async () => Array.from({ length: count }, (_, i) => ({
        id: 'user:shot-' + i, name: count === 1 ? 'video-node-prompt-editor-v4-8' : '镜头设计 ' + (i + 1),
        source: 'user', description: '按剧本动作拆分镜头', hasScripts: false,
      }))
    }, count)
    await page.locator('[data-canvas-pet]').dblclick()
    await draft.fill(text)
    await trigger.waitFor()
    if (width >= 390) assert.match(await trigger.innerText(), /Skill/)
    const before = await chat.boundingBox()
    await trigger.click()
    await options.first().waitFor()
    assert.equal(await options.count(), count)
    const panel = await chat.boundingBox()
    const box = await menu.boundingBox()
    const info = JSON.stringify({ theme, width, count, before, panel, box })
    assert.ok(Math.abs(panel.width - width) <= 2, info)
    assert.ok(Object.keys(panel).every(key => Math.abs(panel[key] - before[key]) <= 1), info)
    assert.ok(box.x >= panel.x - 1 && box.x + box.width <= panel.x + panel.width + 1, info)
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, info)
    await reachable(draft, info)
    await reachable(trigger, info)
    await reachable(options.first(), info)
    if (count === 1) {
      if (width === 600) assert.ok(box.height < panel.height / 2, info)
      else assert.ok(box.y + box.height <= panel.y || box.y >= panel.y + panel.height, info)
      assert.equal(await search.isVisible(), false)
      await menu.getByRole('button', { name: '搜索 Skill', exact: true }).click()
      await search.fill('镜头')
      await search.press('Enter')
      await menu.waitFor({ state: 'hidden' })
      assert.match(await chat.getByLabel('已选择的 Skill').innerText(), /video-node-prompt-editor-v4-8/)
      const send = chat.getByRole('button', { name: '发送', exact: true })
      await reachable(send, info)
      const footer = await send.boundingBox()
      const selected = await chat.boundingBox()
      assert.ok(footer.y + footer.height < selected.y + selected.height, info)
      assert.equal(await draft.inputValue(), text)
      await trigger.click()
      await menu.waitFor()
      await draft.click()
      await menu.waitFor({ state: 'hidden' })
      assert.equal(await draft.inputValue(), text)
      continue
    }
    await reachable(search, info)
    const list = menu.locator('.canvas-assistant__skill-results')
    assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight), info)
    await search.press('ArrowUp')
    await reachable(options.last(), info)
    assert.ok(await list.evaluate(el => el.scrollTop > 0), info)
    await search.fill('镜头设计 50')
    await menu.getByRole('radio', { name: '镜头设计 50', exact: true }).click()
    await menu.waitFor({ state: 'hidden' })
    const chip = await chat.getByLabel('已选择的 Skill').innerText()
    assert.match(chip, /仅本条/)
    assert.match(chip, /镜头设计 50/)
    assert.equal(await draft.inputValue(), text)
    await trigger.click()
    await search.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await trigger.evaluate(el => el === document.activeElement))
    assert.equal(await draft.inputValue(), text)
  }
})
