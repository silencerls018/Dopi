import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/crew-project-isolation.fixture.tsx', 'crew-project-isolation-browser', async (page, { base, output }) => {
  await page.goto(base)
  page.on('pageerror', (error) => console.error(error.message))
  await page.waitForFunction(() => window.isolation)
  await page.evaluate(() => window.isolation.switchTo('project-A'))
  await page.waitForFunction(() => window.isolation.pending('project-A') === 2)
  await page.evaluate(() => window.isolation.resolve('project-A'))
  await page.waitForFunction(() => window.isolation.snapshot().nodes.length === 4)

  // React reuses both hooks. A's data remains cached while B's request is pending.
  await page.evaluate(() => window.isolation.switchTo('project-B', false))
  await page.waitForFunction(() => window.isolation.pending('project-B') === 2)
  const switching = await page.evaluate(() => window.isolation.snapshot())
  fs.writeFileSync(path.join(output, 'switch-snapshot.json'), JSON.stringify(switching, null, 2))
  assert.equal(switching.nodes.length, 0, 'A results must not be delivered into B during project switch')
  assert.equal(switching.archive.length, 0, 'A results must not enter B prompt archive')
  assert.equal(switching.receipts.some((key) => key.includes('project-B:project-A')), false)

  await page.evaluate(() => window.isolation.resolve('project-B'))
  await page.waitForTimeout(500)
  assert.equal((await page.evaluate(() => window.isolation.snapshot())).nodes.length, 0, 'wait for hydration and persistence')
  await page.evaluate(() => window.isolation.ready())
  await page.waitForFunction(() => window.isolation.snapshot().nodes.length === 4)
  await page.waitForTimeout(700)
  assert.equal((await page.evaluate(() => window.isolation.snapshot())).nodes.length, 4, 'deliver once after readiness')

  // Late response from a departed project must not overwrite the next project.
  await page.evaluate(() => window.isolation.switchTo('project-C'))
  await page.waitForFunction(() => window.isolation.pending('project-C') === 2)
  await page.evaluate(() => { window.isolation.switchTo(''); window.isolation.switchTo('project-D') })
  await page.waitForFunction(() => window.isolation.pending('project-D') === 2)
  await page.evaluate(() => window.isolation.resolve('project-C'))
  await page.waitForTimeout(200)
  assert.equal((await page.evaluate(() => window.isolation.snapshot())).nodes.length, 0)
  // A failed fetch must retry even if the server mtime is unchanged.
  await page.evaluate(() => window.isolation.resolve('project-D', false))
  await page.waitForFunction(() => window.isolation.pending('project-D') === 2, null, { timeout: 7000 })
  await page.evaluate(() => window.isolation.resolve('project-D'))
  await page.waitForFunction(() => window.isolation.snapshot().nodes.length === 4)
  const final = await page.evaluate(() => window.isolation.snapshot())
  assert.ok(final.nodes.some((node) => node.title === 'project-D人物图'))
  assert.equal(final.nodes.some((node) => /project-[ABC]/.test(node.title)), false)
  fs.writeFileSync(path.join(output, 'passed.json'), JSON.stringify(final, null, 2))
  console.log('PASS: project switch, pending hydration, late response, transient failure, exactly-once delivery')
})
