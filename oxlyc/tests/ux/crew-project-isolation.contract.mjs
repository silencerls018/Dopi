import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/crew-project-isolation.fixture.tsx', 'crew-project-isolation-browser', async (page, { base, output }) => {
  const snapshot = () => page.evaluate(() => window.isolation.snapshot())
  const pending = id => page.evaluate(id => window.isolation.pending(id), id)
  const switchTo = async (id, ready = true) => {
    await page.evaluate(([id, ready]) => window.isolation.switchTo(id, ready), [id, ready])
    if (id) assert.equal(await pending(id), 1, 'one project query for both deliveries')
  }
  const resolve = (id, ok = true) => page.evaluate(([id, ok]) => window.isolation.resolve(id, ok), [id, ok])
  const delivered = async id => {
    await page.waitForFunction(id => window.isolation.snapshot().receipts.filter(key => key.includes(':' + id + ':')).length === 2,
      id, { timeout: 5000 })
    const data = await snapshot()
    assert.deepEqual(data.nodes.map(node => node.kind).sort(), ['image', 'text', 'video'])
    assert.ok(data.nodes.some(node => node.title === id + '人物图'))
    assert.ok(data.nodes.some(node => node.kind === 'text' && node.title.includes(id + '-director')))
    assert.deepEqual(data.archive, [id + '-director:reply'], 'only current v3 payloads reach the archive')
    assert.equal(data.receipts.some(key => key.includes('-obsolete:')), false, 'no receipt for v2')
    assert.equal(data.saves.filter(project => project === id).length, 2, 'each recipient saved its delivery once')
    return data
  }
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.goto(base)
  await page.waitForFunction(() => window.isolation)
  await switchTo('project-A')
  await resolve('project-A')
  const first = await delivered('project-A')
  assert.deepEqual(first.calls, { checks: 1, details: 1 })
  // Run the real four-second interval against an unchanged project for one minute.
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
  const before = await snapshot()
  await page.clock.runFor(60_000)
  const stable = await snapshot()
  const minute = { checks: stable.calls.checks - before.calls.checks, details: stable.calls.details - before.calls.details }
  assert.deepEqual(minute, { checks: 15, details: 0 })
  assert.deepEqual(stable.nodes, first.nodes)
  assert.deepEqual(stable.saves, first.saves)
  await page.clock.resume()

  await switchTo('project-B', false)
  const switching = await snapshot()
  fs.writeFileSync(path.join(output, 'switch-snapshot.json'), JSON.stringify(switching, null, 2))
  assert.equal(switching.nodes.length, 0, 'A results must not be delivered into B during project switch')
  assert.equal(switching.archive.length, 0, 'A results must not enter B prompt archive')
  assert.equal(switching.receipts.some(key => key.includes('project-B:project-A')), false)
  await resolve('project-B')
  await page.clock.runFor(500)
  assert.equal((await snapshot()).nodes.length, 0, 'wait for hydration and persistence')
  await page.evaluate(() => window.isolation.ready())
  await page.clock.runFor(700)
  await delivered('project-B')

  // Late results, failed fetch with unchanged mtime, and rechecking deleted cards.
  await switchTo('project-C')
  await switchTo('')
  await switchTo('project-D')
  await resolve('project-C')
  await page.clock.runFor(200)
  assert.equal((await snapshot()).nodes.length, 0)
  await resolve('project-D', false)
  await page.clock.runFor(4_000)
  assert.equal(await pending('project-D'), 1)
  await resolve('project-D')
  const final = await delivered('project-D')
  assert.equal(final.nodes.some(node => /project-[ABC]/.test(node.title)), false)
  assert.equal(final.saves.includes('project-C'), false)
  await page.evaluate(() => { window.isolation.clearNodes(); window.isolation.refresh() })
  await page.clock.runFor(4_000)
  assert.equal(await pending('project-D'), 1)
  await resolve('project-D')
  await page.clock.runFor(700)
  assert.equal((await snapshot()).nodes.length, 0, 'deleted cards must stay deleted')

  // A response pending when the user resets a project cannot be delivered after reset.
  await switchTo('project-E')
  const blocked = await snapshot()
  await page.clock.runFor(8_000)
  assert.deepEqual((await snapshot()).calls, blocked.calls, 'a slow query cannot overlap another poll')
  await page.evaluate(() => window.isolation.reset('project-E'))
  await resolve('project-E')
  const resetting = await snapshot()
  await page.clock.runFor(8_000)
  assert.deepEqual((await snapshot()).calls, resetting.calls, 'no polling during reset')
  await page.evaluate(() => window.isolation.finishReset('project-E'))
  assert.equal(await pending('project-E'), 1)
  assert.equal((await snapshot()).nodes.length, 0)
  await resolve('project-E')
  await delivered('project-E')
  await switchTo('')
  const closed = await snapshot()
  await page.clock.runFor(8_000)
  assert.deepEqual((await snapshot()).calls, closed.calls, 'no polling outside the studio')
  fs.writeFileSync(path.join(output, 'passed.json'), JSON.stringify({ ...final, minute }, null, 2))
  console.log('PASS', { minute, projectIsolation: true, hydration: true, retry: true, receipts: true, reset: true })
})
