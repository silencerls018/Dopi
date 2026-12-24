import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

const original = '按资产卡用底图重新生成一张'
const rewrite = '帮我改一下资产卡的提示词'
const baseImage = { name: 'shape.webp', mimeType: 'image/webp',
  buffer: Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64') }

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-card-intent', async (page, { base }) => {
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = name => page.getByRole('button', { name, exact: true })
  async function send(text) {
    await input.fill(text)
    await button('发送').click()
  }
  for (const agent of ['workbuddy', 'hermes']) {
    const stream = agent === 'hermes' ? 'hermesRequests' : 'requests'
    async function start(request, longList = false) {
      await page.goto(base + '?attachments=1')
      await input.waitFor()
      if (agent === 'hermes') {
        const toggle = button('Hermes 模式')
        if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
      } else {
        const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
        await button('选择本机智能体').click()
        if (!await dialog.isVisible()) await button('选择本机智能体').click()
        await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
      }
      await page.evaluate(longList => {
        const list = ['牡丹', '月亮', ...(longList ? ['荷花', '蓝天', '星空', '白云', '松林'] : [])]
        const assets = list.map((name, n) => ({ name, id: 'card' + n, category: 'prop', prompt: '仅供选卡使用' }))
        globalThis.oxlycDesktop.dramaAssets = {
          read: async () => ({ revision: 1, document: { library: { assets }, generation: {} } }),
          write: async () => { throw new Error('test must not modify assets') },
        }
        globalThis.nativeCanvasFixture.seedCanvas([], [])
      }, longList)
      if (request === original) {
        await page.getByLabel('添加聊天文件').setInputFiles(baseImage)
        await page.locator('.canvas-assistant__composer [data-attachment-status="ready"]').waitFor()
      }
      await send(request)
      const picker = longList ? page.getByText('有 7 张可能的资产卡', { exact: false }) : button('月亮')
      await picker.waitFor({ timeout: 6000 })
      assert.equal(await page.evaluate(() => globalThis.nativeCanvasAudit.reservations.length), 0)
    }
    async function followup(text) {
      await send(text)
      await page.waitForFunction(key => globalThis.nativeCanvasAudit[key].length, stream, { timeout: 6000 })
      const rows = await page.evaluate(key => globalThis.nativeCanvasAudit[key], stream)
      assert.equal(rows.length, 1)
      return rows[0]
    }
    for (const [request, text] of [
      [original, '是月亮，不画了'], [original, '是月亮，不画了，给我写首诗'], [original, '是月亮，加一片海'],
      [rewrite, '换个话题，帮我写首关于月亮的诗'], [rewrite, '帮我写一个提示词'], [rewrite, '帮我写首诗'],
    ]) {
      await start(request)
      const row = await followup(text)
      assert.equal(row.message ?? row.prompt, text)
      assert.ok(!row.attachments?.length && !row.assetFeedbackCardId)
      assert.ok(!['cardWrite', 'cardGenerate'].includes(row.assetFeedback))
      assert.ok(!JSON.stringify(row).includes(request))
      assert.ok(!JSON.stringify(row).includes('仅供选卡使用'))
      console.log('PASS', agent, text, row.assetFeedback ?? 'ordinary')
    }
    for (const [request, text, mode, longList] of [[original, '第二张', 'cardGenerate'], [rewrite, '月亮', 'cardWrite'],
      [original, '我选道具月亮', 'cardGenerate', true], [rewrite, '我选月亮', 'cardWrite', true]]) {
      await start(request, longList)
      const row = await followup(text)
      assert.equal(row.message ?? row.prompt, request)
      assert.equal(row.assetFeedbackCardId, 'card1')
      assert.equal(row.assetFeedback, mode)
      assert.equal(row.attachments?.length ?? 0, request === original ? 1 : 0)
      console.log('PASS', agent, text, mode)
    }
    for (const text of ['把这张图加入资产库，然后帮我写首诗', '把这张图入库并改名为蓝月亮']) {
      await start(rewrite)
      const row = await followup(text)
      assert.equal(row.message ?? row.prompt, text)
      assert.ok(!row.assetFeedbackCardId)
      await page.evaluate(agent => {
        const text = '已收到其他要求。'
        if (agent === 'hermes') globalThis.nativeCanvasFixture.finishHermes(text)
        else globalThis.nativeCanvasFixture.emit({ type: 'result', result: { text } })
      }, agent)
      await page.getByText('本轮未入库', { exact: false }).waitFor({ timeout: 6000 })
      console.log('PASS', agent, text, 'full request and publication notice')
    }
  }
})
