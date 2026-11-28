import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const baseline = process.argv.includes('--baseline')
await withProductionFixture('tests/ux/node-dropdown-performance.fixture.tsx', 'node-dropdown-performance', async (page, { base, output }) => {
  const results = []
  for (const count of [30, 300, 1000]) {
    await page.goto(`${base}?count=${count}`)
    await page.getByText('Toggle panel', { exact: true }).click()
    await page.waitForFunction(() => window.dropdownAudit.mountedMs > 0)
    const closed = await page.evaluate(() => ({ ...window.dropdownAudit,
      options: document.querySelectorAll('[role=option]').length, dom: document.querySelectorAll('*').length,
    }))
    await page.getByRole('button', { name: 'Model', exact: true }).click()
    await page.getByRole('option', { name: 'Model 0 Provider', exact: true }).waitFor()
    const opened = await page.evaluate(() => ({ options: document.querySelectorAll('[role=option]').length,
      commits: window.dropdownAudit.commits }))
    assert.equal(opened.commits, closed.commits, 'Opening dropdown must not rerender its parent')
    await page.getByRole('button', { name: 'Outside', exact: true }).click()
    if (!baseline) await page.waitForFunction(() => document.querySelectorAll('[role=option]').length === 0)
    if (!baseline) {
      const trigger = page.getByRole('button', { name: 'Model', exact: true })
      await trigger.focus()
      await page.keyboard.press('ArrowDown')
      await page.getByRole('option', { name: 'Model 0 Provider', exact: true }).waitFor()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('output').textContent(), '2', 'Keyboard must skip disabled option 1')
      await page.waitForFunction(() => document.querySelectorAll('[role=option]').length === 0)
      await trigger.press('ArrowUp')
      await page.getByRole('option', { name: 'Model 2 Provider', exact: true }).waitFor()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('output').textContent(), '0', 'Reopen must navigate from current selection')
      await trigger.click()
      await page.getByRole('option', { name: `Model ${count - 1} Provider`, exact: true }).click()
      assert.equal(await page.locator('output').textContent(), String(count - 1), 'Last option remains reachable')
      await trigger.press('Space')
      await page.getByRole('option', { name: `Model ${count - 1} Provider`, exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => document.querySelectorAll('[role=option]').length === 0)
      assert(await trigger.evaluate((el) => el === document.activeElement))
    }
    results.push({ count, closed, opened })
    if (!baseline) assert.equal(closed.options, 0, 'Closed menus must not retain options')
  }
  console.log(JSON.stringify(results, null, 2))
  fs.writeFileSync(path.join(output, baseline ? 'before.json' : 'after.json'), JSON.stringify(results, null, 2))
})
