// node tests/ux/canvas-pet-script.e2e.mjs
// Real browser drop, production pet, artwork, canvas, composer and chat lifecycle.
// Only desktop file storage, the saved analysis snapshots and Hermes transport are isolated.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet-script.fixture.tsx', 'canvas-pet-script', async (page, { base, output }) => {
  page.setDefaultTimeout(9000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify(['pet-test', 'garden']), '{"mode":"hermes"}')
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const filename = '分场稿.txt'
  const file = path.join(output, filename)
  fs.writeFileSync(file, '《潮汐邮局》\n第一集\n1-1 夜 邮局内\n铜钥匙躺在信封里。\n1-2 晨 邮局外\n铜钥匙闪了一下。')
  const original = 'oxlyc-local://asset/pet-test/' + encodeURIComponent(filename)
  const actor = page.locator('[data-canvas-pet]')
  const chat = page.locator('.canvas-assistant[data-collapsed="false"]')
  const ribbon = page.locator('canvas[data-pet-script-effects~="ribbon"]:not([hidden])')
  const flight = page.locator('canvas[data-pet-script-effects~="flight"]:not([hidden])')
  const tray = page.locator('[data-pet-script-tray]')
  const capture = async name => {
    if (name === 'tug' || name === 'thought') await page.locator('[data-pet-thought]').evaluate(el =>
      Promise.allSettled(el.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished)))
    await page.screenshot({ path: path.join(output, name + '.png') })
  }
  const visibleIcon = async () => {
    const [paper, bubble] = await Promise.all([page.locator('.script-document').boundingBox(), chat.boundingBox()])
    const viewport = page.viewportSize()
    assert.ok(paper.x >= 0 && paper.y >= 0 && paper.x + paper.width <= viewport.width &&
      paper.y + paper.height <= viewport.height, 'The complete document stays on screen')
    assert.ok(paper.x + paper.width <= bubble.x || bubble.x + bubble.width <= paper.x ||
      paper.y + paper.height <= bubble.y || bubble.y + bubble.height <= paper.y, 'The assistant bubble leaves the document visible')
  }
  try {
    await page.goto(base)
    await actor.waitFor()
    await page.evaluate(() => {
      const api = window.oxlycDesktop
      const audit = window.petTest
      audit.imports = []
      const files = new Map(), fallback = window.fetch
      window.fetch = async (url, ...args) => files.has(url) ? new Response(files.get(url)) : fallback(url, ...args)
      api.assets.importFile = async ({ projectId, fileName, bytes }) => {
        audit.imports.push({ projectId, fileName })
        const url = 'oxlyc-local://asset/' + projectId + '/' + encodeURIComponent(fileName)
        files.set(url, bytes)
        return { data: { url } }
      }
      api.script = { extract: async (_, bytes) => {
        audit.text = new TextDecoder().decode(bytes)
        return { ok: true, text: audit.text }
      } }

      const taskId = 'a'.repeat(64)
      const row = { taskId, scope: '全剧', mode: 'full', status: 'collecting', promptSource: '测试写词',
        completed: 0, total: 2, revision: 1, updatedAt: Date.now() }
      audit.details = []
      audit.summaries = []
      api.dramaAssets = {
        analyses: async project => {
          audit.summaries.push([project, row.completed])
          return project === 'pet-test' ? [{ ...row }] : []
        },
        analysis: async (project, id) => {
          audit.details.push([project, id, row.completed])
          const props = ['铜钥匙']
          return { ...row, script: audit.text, raw: row.completed ? {
            meta: { title: '潮汐邮局' }, roles: [], rows: [],
            assets: { 人物资产: [], 场景资产: [], 道具资产: props.map(name => [name, '第 1 集', '一把带锈斑的铜钥匙']) },
            scene_index: Array.from({ length: row.completed }, (_, i) => ({ sc: '1-' + (i + 1), scname: '邮局', props, scenes: [] })),
          } : null }
        },
      }
      audit.submit = completed => {
        Object.assign(row, { completed, revision: completed + 1, updatedAt: Date.now(),
          status: completed === row.total ? 'ready' : 'collecting' })
        audit.emit({ type: 'canvas-activity', activity: {
          id: 'turn-' + completed, toolName: 'oxlyc_drama_analysis', label: '全剧资产分析',
          status: 'done', dramaTaskId: taskId, message: '已交稿 ' + completed + ' / 2 段', finishedAt: Date.now(),
        } })
      }
    })

    const cdp = await page.context().newCDPSession(page)
    const b = await actor.boundingBox()
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', {
      type, x: b.x + b.width / 2, y: b.y + b.height / 2, data: { items: [], files: [file], dragOperationsMask: 1 },
    })
    const action = chat.getByRole('button', { name: '拆资产', exact: true })
    await action.waitFor()
    const icon = page.locator('[data-script-icon]')
    await chat.getByRole('button', { name: '读剧本', exact: true }).waitFor()
    await icon.waitFor()
    assert.equal(await icon.textContent(), 'TXT')
    const document = await page.evaluate(() => window.petTest.snapshot().nodes.find(n => n.meta?.source === 'script-file'))
    assert.equal(document.title, '潮汐邮局')
    assert.equal(document.meta.scriptUrl, original)
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0, 'Dropping a file never sends it')
    await capture('drop')
    await visibleIcon()

    await action.click()
    await page.waitForFunction(() => window.petTest.requests.length === 1)
    const req = await page.evaluate(() => window.petTest.requests[0])
    assert.deepEqual(await page.evaluate(() => window.savedSceneNames), ['花园', '1-1', '1-2'])
    const instruction = req.message ?? req.prompt
    assert.match(instruction, /oxlyc_drama_analysis/)
    assert.match(instruction, /attachmentId/)
    assert.doesNotMatch(instruction, /sourceNodeId=/)
    assert.equal(req.attachments.length, 1)
    assert.ok(req.attachments[0].id)
    assert.equal(req.attachments[0].url, original)
    assert.deepEqual(req.attachments[0].source, { projectId: 'pet-test', canvasId: 'garden', nodeId: document.id })
    assert.deepEqual(await page.evaluate(() => window.petTest.imports), [{ projectId: 'pet-test', fileName: filename }])
    console.log('PASS one external TXT import, title, linked icon, and original attachmentId for the assets action')

    await page.evaluate(() => window.petTest.emit({ type: 'content-delta', delta: '已交稿 1 / 2 段' }))
    await chat.getByText('已交稿 1 / 2 段', { exact: true }).waitFor()
    assert.equal(await flight.count(), 0)
    assert.deepEqual(await page.evaluate(() => window.petTest.details), [], 'Model narration cannot deliver an asset')
    await page.evaluate(() => window.petTest.submit(0))
    await page.locator('[data-canvas-pet][data-pet-script]').waitFor()
    await page.waitForFunction(() => window.petTest.summaries.some(([project, count]) => project === 'pet-test' && count === 0))
    await ribbon.waitFor()
    assert.equal(await flight.count(), 0, 'No cards before a saved segment')
    await capture('reading')
    const [x, y] = (await ribbon.getAttribute('data-tug-point')).split(',').map(Number)
    const beforeTug = await page.evaluate(() => window.petTest.snapshot())
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 12, y + 40, { steps: 8 })
    await page.mouse.up()
    await page.locator('[data-pet-thought]').filter({ hasText: '发带会痒' }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.petTest.snapshot()), beforeTug, 'Tugging the ribbon leaves the canvas untouched')
    await capture('tug')
    const star = page.getByRole('button', { name: '冉冉在想什么？' })
    await star.click()
    await page.locator('[data-pet-thought]').waitFor()
    const firstThought = await page.locator('[data-pet-thought]').innerText()
    await star.click()
    assert.notEqual(await page.locator('[data-pet-thought]').innerText(), firstThought)
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 1, 'Thoughts are local and cannot submit messages')
    await capture('thought')
    await visibleIcon()
    await page.evaluate(() => window.petTest.submit(1))
    await flight.waitFor()
    await tray.waitFor()
    // Capture the card after the glow leaves the hair clip and before it lands.
    await page.waitForTimeout(845)
    await capture('delivery')
    await flight.waitFor({ state: 'hidden' })
    await page.evaluate(() => {
      window.petTest.submit(2)
      window.petTest.finish('拆解清单已准备好。')
    })
    await page.waitForFunction(() => window.petTest.details.some(([, , count]) => count === 2))
    await ribbon.waitFor({ state: 'hidden' })
    assert.equal(await flight.count(), 0, 'A prop reused in segment two is not thrown again')
    assert.deepEqual(await page.evaluate(() => window.petTest.details),
      [1, 2].map(count => ['pet-test', 'a'.repeat(64), count]))
    assert.match(await tray.innerText(), /待核对/)
    await tray.click()
    await page.getByText('铜钥匙', { exact: true }).waitFor()
    assert.equal(await page.locator('.pet-script-tray li').count(), 1)
    assert.equal(await tray.locator('b').textContent(), '1')
    assert.equal(await icon.count(), 1)
    assert.equal(await page.evaluate(() => window.petTest.generated), 0)
    await capture('review')
    console.log('PASS trusted task, live ribbon, saved card, reuse and review tray without media generation')

    await page.evaluate(() => window.addEventListener('oxlyc:open-drama-assets', e => {
      window.petTest.opened = e.detail
    }, { once: true }))
    await page.locator('.pet-script-tray__open').click()
    assert.deepEqual(await page.evaluate(() => window.petTest.opened), {
      projectId: 'pet-test', taskId: 'a'.repeat(64), openSkill: false, openRewrite: false,
    })
    assert.equal(await page.locator('.pet-script-confirmed').count(), 0, 'Opening an analysis does not apply it')
    const handOver = async () => {
      await chat.getByRole('button', { name: '收起助手', exact: true }).click()
      await chat.waitFor({ state: 'hidden' })
      const source = await icon.boundingBox()
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
      await page.mouse.down()
      const target = await actor.boundingBox()
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 16 })
      await page.mouse.up()
      await action.waitFor()
    }
    await handOver()
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 1, 'A handoff does not submit a request')
    assert.deepEqual(await page.evaluate(id => window.petTest.snapshot().nodes.find(n => n.id === id).position, document.id),
      document.position, 'The icon stays in place')
    const question = '第二场里出现了什么道具？'
    await chat.getByRole('textbox', { name: '画布助手输入' }).fill(question)
    await capture('handoff')
    await visibleIcon()
    await chat.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(() => window.petTest.requests.length === 2)
    const followUp = await page.evaluate(() => window.petTest.requests[1])
    assert.ok((followUp.message ?? followUp.prompt).includes(question))
    assert.equal(followUp.attachments.length, 1)
    assert.equal(followUp.attachments[0].url, original)
    assert.deepEqual(followUp.attachments[0].source, req.attachments[0].source)
    assert.equal(await page.evaluate(() => window.petTest.imports.length), 1, 'Handing over an icon reuses the original')
    await page.evaluate(() => window.petTest.finish('第二场也出现了铜钥匙。'))
    await chat.getByText('第二场也出现了铜钥匙。', { exact: true }).waitFor()
    console.log('PASS natural-language chat with existing script icon without any second upload')
    assert.equal(await action.count(), 0, 'A one-turn drop must clear once answered')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await handOver()
    await chat.getByRole('button', { name: '读剧本', exact: true }).click()
    await page.waitForFunction(() => window.petTest.requests.length === 3)
    const read = await page.evaluate(() => window.petTest.requests[2])
    assert.equal(read.attachments[0].url, original)
    assert.match(read.message ?? read.prompt, /nextOffset/)
    assert.match(read.message ?? read.prompt, /分场建立视频提示词草稿/)
    assert.equal(await page.evaluate(() => window.petTest.imports.length), 1)
    assert.doesNotMatch(read.message ?? read.prompt, /oxlyc_drama_analysis/)
    await ribbon.waitFor()
    await page.evaluate(() => window.petTest.finish('这是一把出现在两场戏中的铜钥匙。'))
    await ribbon.waitFor({ state: 'hidden' })
    assert.equal(await tray.count(), 0, 'Reading the script alone leaves the asset library alone')
    console.log('PASS script handoff under reduced motion, original document, scene drafts and no card delivery')
  } catch (error) {
    await capture('failed')
    throw error
  }
})
