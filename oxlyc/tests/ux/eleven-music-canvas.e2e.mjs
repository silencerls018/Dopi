import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture(
  'tests/ux/elevenlabs-canvas.fixture.tsx',
  'eleven-music-canvas',
  async (page, { base, output }) => {
    page.setDefaultTimeout(6000)
    await page.goto(base)
    await page.waitForFunction(() => !!window.elevenCanvas)
    await page.evaluate(() => {
      window.elevenCanvas.music()
      window.plans = []
      window.oxlycDesktop.music.composePlan = async (input) => {
        window.plans.push(input)
        return {
          styles: '管弦乐',
          avoid: '电吉他',
          sections: ['序曲', '主歌', '尾奏'].map((name, i) => ({
            name,
            duration_ms: 15000,
            styles: '',
            avoid: '',
            context: 'high',
            lyrics: i === 1 ? '看见海上的晨光' : '',
          })),
        }
      }
    })
    const card = page.locator('.eleven-music-composer')
    const run = page.locator('[data-inline-generate]')
    const click = async (name) => page.getByRole('button', { name, exact: true }).click()
    const fill = async (name, text) => page.getByLabel(name).fill(text)
    const screenshot = async (name) => {
      await card.evaluate((el) => (el.scrollTop = 0))
      await page.waitForTimeout(150)
      assert.equal(await card.evaluate((el) => el.scrollWidth > el.clientWidth + 1), false)
      await card.screenshot({ path: path.join(output, name + '.png') })
    }
    await page.setViewportSize({ width: 560, height: 1000 })
    await fill('时长（秒）', '17.25')
    await page.locator('[contenteditable=true]').fill('清晨，海边的钢琴与弦乐')
    await page.getByRole('combobox', { name: '人声' }).selectOption('allow')
    await screenshot('text')
    await page.waitForFunction(() => window.elevenCanvas.canvas.getState().nodes[0].prompt.includes('清晨'))
    const draft = await page.evaluate(() => window.elevenCanvas.request())
    assert.equal(draft.extras.music_length_ms, 17250)
    assert.equal(draft.extras.force_instrumental, false)
    await click('分段编曲')
    await page.getByText('用 AI 拟定或修改方案', { exact: false }).first().click()
    await fill('编曲要求', '写一首 45 秒的主题曲')
    await click('拟定新方案')
    await page.getByText(/新方案预览/).waitFor()
    assert.equal(await run.isDisabled(), true)
    assert.equal(await page.evaluate(() => window.elevenCanvas.audit.runs.length), 0)
    assert.equal(await page.getByLabel('段落名称').inputValue(), 'Intro')
    await click('替换当前方案')
    await click('修改当前方案')
    await page.getByText(/新方案预览/).waitFor()
    assert.equal(await page.evaluate(() => window.plans[1].source.sections.length), 3)
    await click('放弃')
    await page.locator('.em-stack > details > summary').first().click()
    await page.locator('.em-strip button').nth(1).click()
    await fill('时长（秒）', '2')
    assert.equal(await run.isDisabled(), true)
    await fill('时长（秒）', '17')
    await click('复制')
    await click('前移')
    await click('删除')
    await screenshot('arrange')
    await page.getByText('输出与高级设置', { exact: false }).click()
    await page.getByLabel('返回内容').selectOption('detailed')
    await page.getByLabel('输出格式').selectOption('mp3_48000_320')
    await fill('随机种子（可选）', '0')
    await run.click()
    await page.waitForFunction(() => window.elevenCanvas.audit.runs.length === 1)
    const result = await page.evaluate(() => window.elevenCanvas.audit.runs[0].request)
    assert.equal(result.extras.archetype.modeId, 'arrange_music')
    assert.equal(result.extras.music_arrangement.sections[1].lyrics, '看见海上的晨光')
    assert.equal(result.extras.music_seed, '0')
    assert.equal(result.extras.output_format, 'mp3_48000_320')
    assert.equal(result.extras.music_plan_prompt, undefined)
    await page.setViewportSize({ width: 390, height: 650 })
    await click('视频配乐')
    assert.equal(await run.isDisabled(), true)
    await page.getByLabel('生成音效').check()
    await page.getByLabel('音乐与音效分轨').check()
    await screenshot('video-narrow')
    await page.getByLabel('生成音效').uncheck()
    assert.equal(await page.evaluate(() => window.elevenCanvas.canvas.getState().nodes[0].meta.separate_tracks), false)
    await page.evaluate(() => window.elevenCanvas.advanced(2))
    await click('局部重绘 / 续写')
    await click('续写结尾')
    await fill('新增时长（秒）', '13.25')
    assert.equal(await page.getByLabel('选区开始（秒）').count(), 0)
    const extend = await page.evaluate(() => window.elevenCanvas.request())
    assert.equal(extend.extras.edit_direction, 'after')
    assert.equal(extend.extras.music_length_ms, 13250)
    await click('循环过渡')
    await fill('过渡时长（秒）', '4.5')
    const loop = await page.evaluate(() => window.elevenCanvas.request())
    assert.equal(loop.extras.edit_direction, 'loop')
    assert.equal(loop.extras.music_bridge_ms, 4500)
    await click('续写结尾')
    await page.setViewportSize({ width: 530, height: 980 })
    await page.evaluate(() => (document.documentElement.dataset.mantineColorScheme = 'dark'))
    await screenshot('extend-dark')
    await page.locator('.em-modes').first().getByText('提取编曲', { exact: true }).click()
    assert.equal(await page.locator('[contenteditable=true]').count(), 0)
    assert.equal(await run.isEnabled(), true)
    await page.evaluate(() => {
      const st = window.elevenCanvas.canvas.getState()
      st.addNodeResult('target', {
        id: 'analysis',
        type: 'audio',
        url: st.nodes[0].result.url,
        createdAt: 1,
        raw: {
          elevenLabsMode: 'extract_music',
          songId: 'demo-song',
          musicDetails: {
            words_timestamps: [{ word: '小船', start_ms: 2000, end_ms: 2500 }],
            waveform_visual: [-250, 500, 450, -700],
            composition_plan: { chunks: [{ text: '[Verse]\n小船', positive_styles: ['抒情'], duration_ms: 30000 }] },
          },
        },
      })
    })
    await page.getByText('载入分段编曲', { exact: true }).click()
    await click('确认替换')
    assert.equal(await page.getByLabel('歌词或演奏指令').inputValue(), '小船')
    const final = await page.evaluate(() => window.elevenCanvas.request())
    assert.equal(final.extras.archetype.modeId, 'arrange_music')
    assert.ok(!final.extras.archetypeInput?.reference_audio_urls?.length)
    await screenshot('extracted-plan')
    await page.getByRole('combobox', { name: '原曲素材' }).selectOption('condition')
    assert.equal(await run.isDisabled(), true)
    await page.getByRole('combobox', { name: '从画布选择已存原曲' }).selectOption('target')
    assert.equal(await run.isEnabled(), true)
    const reused = await page.evaluate(() => window.elevenCanvas.request())
    assert.equal(reused.extras.music_arrangement.sections[0].condition.song_id, 'demo-song')
    console.log(
      'PASS: six music modes, editable AI plans, disabled invalid durations, explicit generation, output controls, video SFX, extension and extracted plan reuse',
    )
  },
)
