import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { withProductionFixture } from './productionFixture.mjs'

async function settleAppearance(page) {
  await page.mouse.move(0, 0)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

await withProductionFixture('tests/ux/workspace-surfaces.fixture.tsx', 'workspace-surfaces', async (page, { base, output }) => {
  page.on('pageerror', error => console.error(error.stack))
  await page.route('**/oxlyc-logo.svg', route => route.fulfill({ path: path.resolve('public/oxlyc-logo.svg'), contentType: 'image/svg+xml' }))
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 1680, height: 1000 })
    await page.goto(`${base}?theme=${theme}`)
    await page.locator('.prompt-library-card').first().waitFor({ timeout: 10000 }).catch(async error => {
      console.error(await page.locator('body').innerText())
      await page.screenshot({ path: path.join(output, 'failure.png') })
      throw error
    })
    await page.locator('[data-preview-asset-id]').first().waitFor()
    await settleAppearance(page)
    const surfaces = await page.locator('.oxlyc-library-page__main, .prompt-library-grid, [data-asset-browser-scroll]').evaluateAll(elements => elements.map(el => { const s = getComputedStyle(el); return { pattern: s.backgroundImage, size: s.backgroundSize, background: s.backgroundColor } }))
    assert.equal(new Set(surfaces.map(s => s.pattern)).size, 1, 'All library grids use the same pattern')
    assert.equal(new Set(surfaces.map(s => s.size)).size, 1)
    assert.equal(new Set(surfaces.map(s => s.background)).size, 1, 'All library grids use the same base color')
    const searches = await page.locator('.studio-search').evaluateAll(elements => elements.map(el => { const s = getComputedStyle(el); return { height: el.getBoundingClientRect().height, radius: s.borderRadius, border: s.borderColor, background: s.backgroundColor } }))
    assert.equal(new Set(searches.map(s => JSON.stringify(s))).size, 1, 'Library searches share size, radius, border and fill')
    fs.writeFileSync(path.join(output, `${theme}-palette.json`), JSON.stringify(await page.locator('.library-start-card--folder, .prompt-library-new, .studio-card, .studio-grid').evaluateAll(elements => elements.slice(0, 12).map(el => {
      const s = getComputedStyle(el)
      return { name: el.className, fill: s.backgroundColor, palette: s.getPropertyValue('--oxlyc-studio-surface'), paper: s.getPropertyValue('--oxlyc-paper'), appearance: s.appearance, scheme: s.colorScheme }
    })), null, 2))
    await page.screenshot({ path: path.join(output, `${theme}-libraries.png`) })
    for (const view of ['project', 'prompt', 'asset', 'dialog']) {
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 850 })
        await page.goto(`${base}?theme=${theme}&view=${view}`)
        const search = page.getByRole('searchbox')
        await search.waitFor()
        const cards = page.locator(view === 'project' ? '.library-project-card' : view === 'prompt' ? '.prompt-library-card' : '[data-asset-browser-preview]')
        await cards.first().waitFor()
        const overflow = await page.locator('.oxlyc-library-page__main, .prompt-library-grid, [data-asset-browser-scroll], [data-asset-browser-dialog] header').evaluateAll(elements => elements.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => ({ name: el.className, client: el.clientWidth, scroll: el.scrollWidth })))
        assert.deepEqual(overflow, [], `${theme}/${view}/${width} has no horizontal content overflow`)
        if (view === 'prompt') {
          const tabs = page.getByRole('tab')
          await tabs.first().focus()
          await page.keyboard.press('ArrowLeft')
          assert.equal(await tabs.last().getAttribute('aria-selected'), 'true')
          assert.ok(await tabs.last().evaluate(tab => tab.matches(':focus-visible')))
          await page.keyboard.press('Home')
          assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
          await page.keyboard.press('Tab')
          assert.ok(await search.evaluate(input => document.activeElement === input))
          const firstRow = await cards.evaluateAll(items => items.filter(item => item.offsetTop === items[0].offsetTop).length)
          if (width === 1280) assert.ok(firstRow >= 4, 'Wide prompt library uses the available space')
        }
        if (view === 'project') {
          const rows = await page.locator('.library-start-card').evaluateAll(buttons =>
            new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top))).size)
          assert.equal(rows, width === 1280 ? 1 : 3, 'Project actions adapt to the window width')
          await cards.first().focus()
          await page.keyboard.press('Enter')
          assert.equal(await page.evaluate(() => surfaceAudit.opened), 'project-0')
        }
        await search.fill('镜中的另一面')
        await page.waitForFunction(selector => document.querySelectorAll(selector).length === 1, view === 'project' ? '.library-project-card' : view === 'prompt' ? '.prompt-library-card' : '[data-asset-browser-preview]')
        await search.fill('不存在的筛选结果')
        await page.waitForFunction(selector => document.querySelectorAll(selector).length === 0, view === 'project' ? '.library-project-card' : view === 'prompt' ? '.prompt-library-card' : '[data-asset-browser-preview]')
        await search.fill('')
        await cards.first().waitFor()
        await search.blur()
        await settleAppearance(page)
        await page.screenshot({ path: path.join(output, `${theme}-${view}-${width}.png`) })
        assert.equal(await page.evaluate(() => surfaceAudit.writes), 0, 'Browsing must not write library data')
        if (view === 'dialog') {
          await page.keyboard.press('Escape')
          await page.locator('[data-asset-browser-dialog]').waitFor({ state: 'detached' })
        }
      }
    }
    console.log(`PASS ${theme}: shared palette/search, all three libraries and picker, wide/narrow, filters and empty results`)
  }
})

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'workspace-settings-surfaces', async (page, { base, output }) => {
  for (const [theme, width] of [['light', 1380], ['dark', 1380], ['dark', 560]]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${base}?theme=${theme}&delay=20`)
    await page.getByRole('heading', { name: '文件与保存', exact: true }).waitFor()
    await settleAppearance(page)
    await page.screenshot({ path: path.join(output, `${theme}-files-${width}.png`) })
    await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
    await page.locator('[data-account-login-settings]').waitFor()
    await settleAppearance(page)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.deepEqual(await page.evaluate(() => settingsFixture.writes), [], 'Opening settings cannot write credentials')
    await page.screenshot({ path: path.join(output, `${theme}-connections-${width}.png`) })
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  }
  console.log('PASS settings: actual file/connection panels, themes, narrow layout, closing and no credential writes')
})
