// node tests/ux/canvas-attachment-actions.e2e.mjs
// Production canvas, assistant, drafts and queue. Only the desktop file service and model transport are simulated.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-attachment-actions', async (page, { base, output }) => {
  page.setDefaultTimeout(6000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const pet = location.search.includes('pet')
    localStorage.setItem('oxlyc.canvas-pet.v1', String(pet))
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify(['pet-test', 'garden']),
      JSON.stringify(pet ? { mode: 'native', agent: 'workbuddy' } : { mode: 'hermes' }))
  })
  const jpg = path.resolve('resources/onboarding-demo/shot-3.jpg')
  await page.route('**/image/*.png', route => route.fulfill({ path: jpg, contentType: 'image/jpeg' }))
  const html = path.join(output, '分镜提示词.html'), txt = path.join(output, '雨夜来客.txt')
  fs.writeFileSync(html, '<p>夜色下的候车厅。</p><p>车票特写。</p>')
  fs.writeFileSync(txt, '雨夜，末班车驶离。')
  const chat = page.locator('.canvas-assistant[data-collapsed="false"]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = name => chat.getByRole('button', { name, exact: true })
  const row = chat.locator('.canvas-assistant__action-row')
  const pet = page.locator('[data-canvas-pet]')
  const cdp = await page.context().newCDPSession(page)
  const drop = async (target, file) => {
    await target.waitFor()
    const b = await target.boundingBox()
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', {
      type, x: b.x + b.width / 2, y: b.y + b.height / 2, data: { items: [], files: [file], dragOperationsMask: 1 },
    })
    await row.waitFor()
    assert.equal(await row.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Buttons fit one line')
  }
  const draft = '正在写的草稿，不能发送'
  const request = async (count, phrase) => {
    await page.waitForFunction(n => window.petTest.requests.length === n, count)
    const req = await page.evaluate(() => window.petTest.requests.at(-1))
    const instruction = req.message ?? req.prompt
    assert.ok(instruction?.includes(phrase), 'Expected ' + phrase + ' in ' + Object.keys(req))
    assert.ok(!instruction.includes(draft))
    assert.ok(!(await chat.innerText()).includes(phrase))
    assert.equal(await input.inputValue(), draft)
    assert.equal(req.attachments.length, 1)
    assert.ok(!req.priorDocuments?.length)
    return req
  }
  const finish = async n => {
    await page.evaluate(i => window.petTest.finish('测试回复 ' + i), n)
    await chat.getByText('测试回复 ' + n, { exact: true }).waitFor()
  }
  const capture = name => chat.screenshot({ path: path.join(output, name + '.png') })
  try {
    await page.goto(base + '?pet')
    await pet.waitFor()
    await page.evaluate(async () => {
      const picture = await fetch('/image/1.png').then(r => r.blob())
      const snapshot = structuredClone(window.petTest.snapshot())
      const node = snapshot.nodes.find(n => n.id === 'shot-1')
      node.prompt = '黄昏，男孩抱着小机器人回家。'
      node.result.url = 'oxlyc-local://asset/pet-test/original.jpg'
      node.result.thumbnailUrl = URL.createObjectURL(picture)
      window.petTest.restoreArt(snapshot)
    })
    await page.waitForFunction(() => window.petTest.snapshot().nodes.find(n => n.id === 'shot-1')?.prompt.includes('黄昏'))
    const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
    await shot.waitFor()
    const source = await shot.boundingBox(), dest = await pet.boundingBox()
    await page.mouse.move(source.x + 35, source.y + 45)
    await page.mouse.down()
    await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 20 })
    await page.mouse.up()
    await row.waitFor()
    assert.deepEqual(await row.getByRole('button').allTextContents(), ['优化提示词', '反推提示词'])
    await capture('pet-node')
    await input.fill(draft)
    await button('优化提示词').click()
    const optimized = await request(1, '黄昏，男孩抱着小机器人回家。')
    assert.deepEqual(optimized.selectedNodeIds, ['shot-1'])
    assert.equal(optimized.attachments[0].url, 'oxlyc-local://asset/pet-test/original.jpg')
    await finish(1)
    assert.equal(await row.count(), 0)
    await page.goto(base + '?pet')
    await pet.waitFor()
    await page.evaluate(() => {
      window.oxlycDesktop.assets.importFile = async () => ({ data: { url: 'oxlyc-local://asset/pet-test/scene.txt' } })
    })
    await drop(pet, txt)
    await capture('pet-text')
    await button('拆分镜').click()
    await button('上传 Skill').waitFor()
    await capture('pet-empty-skills')
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
    for (const floating of [true, false]) {
      await page.goto(base + (floating ? '?pet' : '?regular'))
      await page.locator('[data-viewport-ready=true]').waitFor()
      await page.evaluate(() => {
        const api = window.oxlycDesktop
        const files = new Map(), fallback = window.fetch
        window.fetch = async (url, ...args) => files.has(url) ? new Response(files.get(url)) : fallback(url, ...args)
        api.assets.importFile = async ({ projectId, fileName, bytes }) => {
          const url = 'oxlyc-local://asset/' + projectId + '/' + encodeURIComponent(fileName)
          files.set(url, bytes)
          return { data: { url } }
        }
        api.script = { extract: async (_, bytes) => {
          const source = new TextDecoder().decode(bytes)
          return { ok: true, text: new DOMParser().parseFromString(source, 'text/html').body.textContent }
        } }
        const skills = []
        api.nativeCanvas.skills = async () => [...skills]
        api.nativeCanvas.importSkill = async () => {
          const skill = { id: 'user:test', name: '叙事短剧分镜', source: 'user', description: '按场次和动作节拍划分镜头', hasScripts: false }
          skills.push(skill)
          return skill
        }
      })
      const form = floating ? 'pet' : 'sidebar'
      await drop(floating ? pet : page.locator('.generation-canvas-v2-assistant__launcher'), jpg)
      assert.deepEqual(await row.getByRole('button').allTextContents(), ['反推提示词'])
      await capture(form + '-image')
      await input.fill(draft)
      await button('反推提示词').click()
      const reverse = await request(1, '忠实复刻')
      assert.equal(reverse.attachments[0].kind, 'image')
      assert.ok(!reverse.selectedNodeIds?.length)
      await drop(input, html)
      assert.deepEqual(await row.getByRole('button').allTextContents(), ['拆资产', '拆分镜', '铺图片节点', '铺视频节点'])
      await button('铺视频节点').click()
      await chat.getByRole('region', { name: '排队消息' }).waitFor()
      assert.equal(await input.inputValue(), draft)
      await finish(1)
      const video = await request(2, 'kind=video')
      assert.equal(video.attachments[0].fileName, '分镜提示词.html')
      await finish(2)
      await drop(input, txt)
      await capture(form + '-script')
      await button('拆分镜').click()
      await button('上传 Skill').waitFor()
      await capture(form + '-upload')
      await button('上传 Skill').click()
      const choice = chat.getByText('叙事短剧分镜', { exact: true })
      await choice.waitFor()
      assert.equal(await page.evaluate(() => window.petTest.requests.length), 2)
      await capture(form + '-skills')
      await choice.click()
      const story = await request(3, '动作节拍')
      assert.equal(story.skillIds?.[0] ?? story.canvasSkillId, 'user:test')
      await finish(3)
      await drop(input, txt)
      await button('拆资产').click()
      const assets = await request(4, 'oxlyc_drama_analysis')
      assert.ok(!assets.canvasSkillId && !assets.skillIds?.length)
      await finish(4)
      await drop(input, html)
      await button('铺图片节点').click()
      await request(5, 'kind=image')
      await finish(5)
      assert.equal(await page.evaluate(() => window.petTest.generated), 0)
      console.log('PASS', form, 'desktop drop, draft isolation, background queue, import Skill, storyboard, library, image and video drafts')
    }
  } catch (error) {
    await page.screenshot({ path: path.join(output, 'failed.png') })
    throw error
  }
})
