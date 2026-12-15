// node tests/ux/canvas-screenshot-privacy.e2e.mjs — no system capture, hotkey registration or real project.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-screenshot-privacy.fixture.tsx', 'canvas-screenshot-privacy', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  const overlay = page.locator('[data-screenshot-crop]')
  const frame = overlay.locator('[data-screenshot-frame]')
  const commit = overlay.locator('[data-screenshot-commit]')
  const closed = () => overlay.waitFor({ state: 'detached' })
  const nodes = () => page.evaluate(() => interactionTest.canvas.getState().nodes.map(node => [node.id, node.result?.url]))
  const commits = () => page.evaluate(() => shotTest.commits)
  const open = async id => {
    await page.evaluate(id => shotTest.emit(id), id)
    await frame.waitFor()
    return frame.boundingBox()
  }
  const cancel = async id => {
    await page.keyboard.press('Escape')
    await closed()
    await page.waitForFunction(id => shotTest.discarded.includes(id), id)
  }
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 3 })
    await page.mouse.up()
  }
  await page.goto(base)
  await page.waitForFunction(() => window.shotTest?.target?.token && document.querySelector('[data-node-id="node-0"]'))
  const initial = await nodes()
  await page.locator('[data-canvas-appearance-trigger]').click()
  const help = page.locator('[data-canvas-shortcuts]')
  await help.locator('summary').click()
  assert.deepEqual((await help.locator('dd').allTextContents()).slice(0, 3), ['Ctrl + 滚轮', 'Shift + 滚轮', '滚轮'])
  await page.getByRole('dialog', { name: '画布设置', exact: true }).screenshot({ path: path.join(output, 'shortcuts.png') })
  await page.getByRole('button', { name: '关闭画布设置', exact: true }).click()
  await open('cancel')
  await cancel('cancel')
  assert.deepEqual(await commits(), [])
  assert.deepEqual(await nodes(), initial)

  const box = await open('crop')
  await drag(box.x + box.width * .75, box.y + box.height * .75, -box.width / 2, -box.height / 2)
  // This move used to resize the crop even though the pointer was already up.
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5)
  await overlay.screenshot({ path: path.join(output, 'selection.png') })
  assert.deepEqual(await commits(), [])
  await commit.click()
  await closed()
  const calls = await commits()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].id, 'crop')
  for (const [key, value] of Object.entries({ sx: 400, sy: 200, sw: 800, sh: 400 })) {
    assert.ok(Math.abs(calls[0].region[key] - value) <= 3, 'Unexpected crop ' + JSON.stringify(calls[0]))
  }
  const afterCrop = await nodes()
  assert.equal(afterCrop.length, initial.length + 1)
  assert.equal(afterCrop.at(-1)[1], 'oxlyc-local://asset/interaction-fixture/assets/crop.png')

  await open('whole')
  await commit.click()
  await closed()
  assert.deepEqual((await commits()).slice(1), [{ id: 'whole', region: null }])
  const afterWhole = await nodes()
  assert.equal(afterWhole.length, afterCrop.length + 1)
  assert.equal(afterWhole.at(-1)[1], 'oxlyc-local://asset/interaction-fixture/assets/whole.png')

  const tiny = await open('tiny')
  await drag(tiny.x + 50, tiny.y + 50, 1, 1)
  assert.ok(await commit.isDisabled(), 'A tiny drag must never default to saving the full screen')
  await cancel('tiny')

  await open('failure')
  await commit.click()
  await page.waitForFunction(() => shotTest.commits.some(c => c.id === 'failure') && !document.querySelector('[data-screenshot-commit]:disabled'))
  assert.deepEqual(await nodes(), afterWhole, 'A failed asset write cannot create a placeholder or preview node')
  if (await overlay.count()) await page.keyboard.press('Escape')
  await closed()

  for (const [id, projectId, canvasId] of [['scene', 'interaction-fixture', 'other'], ['project', 'another-project', 'other']]) {
    await open(id)
    const oldToken = await page.evaluate(() => shotTest.target.token)
    await page.evaluate(([project, canvas]) => shotTest.change(project, canvas), [projectId, canvasId])
    await closed()
    await page.waitForFunction(([p, c, old]) => shotTest.target?.projectId === p && shotTest.target.canvasId === c &&
      shotTest.target.token !== old, [projectId, canvasId, oldToken])
    await page.evaluate(token => shotTest.emit('late', token), oldToken)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await overlay.count(), 0, 'Late captures cannot reappear on a different canvas')
  }
  assert.deepEqual((await commits()).map(c => c.id), ['crop', 'whole', 'failure'])
  assert.deepEqual(await nodes(), afterWhole)
  assert.equal(await page.evaluate(() => shotTest.leakedPreview), false, 'Preview URLs never enter the graph, even transiently')
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS screenshot cancel, reverse crop, pointer release, full screen, tiny drag, failure, project and canvas switches')
})
