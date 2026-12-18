// node tests/ux/audio-trim-characters.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/audio-silence.fixture.tsx', 'audio-trim-characters', async (page, { base, output }) => {
  page.setDefaultTimeout(5500)
  await page.addInitScript(() => {
    const params = new URLSearchParams(location.search)
    let revision = 0, publish, ready
    const wait = params.has('delayed') ? new Promise(resolve => { ready = resolve }) : Promise.resolve()
    const names = ['张冬曦', '林岚 / 阿岚', '周北']
    if (params.has('long')) names.push('测试用的超长角色名称'.repeat(11), ...Array.from({ length: 30 }, (_, i) => '路人' + i))
    const role = (name, i, id = 'r' + i) => ({
      id, subjectId: 'role:' + i, subject: name, category: 'character', name: name + '（大衣）',
      canonicalName: name + '-look-' + id, dependencies: [], usages: [], states: [], prompt: '', archived: false,
    })
    const assets = [...names.map((name, i) => role(name, i)), role(names[0], 0, 'otherLook'),
      { ...role('旧角色', 'old'), archived: true }, { ...role('楼梯', 'scene'), category: 'scene' },
      { ...role('钥匙', 'prop'), category: 'prop' }]
    window.trimLibrary = {
      read: async id => {
        if (id !== 'audio-test') throw Error('Wrong project')
        await wait
        if (params.has('failed')) throw Error('unavailable')
        return { revision: ++revision, document: {
          version: 1, generation: {}, layout: {},
          library: { version: 1, scenes: [], assets: params.has('empty') ? assets.slice(-3) : assets,
            cast: names.map((name, key) => ({ name, key: String(key), type: '' })) },
        } }
      },
      onAnalysisCardsPublished(listener) { publish = listener; return () => { publish = null } },
    }
    window.trimControls = { ready: () => ready(), refresh: () => publish('audio-test'), revision: () => revision }
  })
  const dialog = page.getByRole('dialog', { name: '裁剪音频' })
  const name = dialog.getByRole('textbox', { name: '新音频名称' })
  const role = dialog.getByRole('button', { name: '选择角色', exact: true })
  const save = dialog.getByRole('button', { name: '另存为新音频' })
  const option = label => page.getByRole('option', { name: label, exact: true })
  const open = async query => {
    await page.goto(base + '?' + query)
    await dialog.waitFor()
    await dialog.getByText(/可去除 .* 秒静音/).waitFor()
    await page.waitForFunction(() => document.querySelector('audio')?.duration === 8)
  }
  const capture = async file => {
    await dialog.screenshot({ path: path.join(output, file + '.png'), animations: 'disabled' })
    const fits = await dialog.evaluate(d => {
      const { left, right } = d.getBoundingClientRect()
      return d.scrollWidth <= d.clientWidth + 1 &&
        Array.from(d.querySelectorAll('.mantine-Combobox-dropdown, .audio-trim-role, .audio-trim-suggestion')).every(el => {
          const rect = el.getBoundingClientRect()
          return rect.left >= left - 1 && rect.right <= right + 1
        })
    })
    assert.ok(fits, file + ' should fit inside the trim dialog')
  }
  const stored = async expected => {
    await save.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await page.evaluate(() => window.trimAudit.calls.map(call => call.name)), [expected])
  }
  await open('')
  await role.click()
  await option('张冬曦').waitFor()
  assert.equal(await page.getByRole('option').count(), 4)
  await capture('menu')
  await option('张冬曦').click()
  assert.equal(await name.inputValue(), '张冬曦音色')
  await capture('chosen')
  await role.click()
  await option('林岚 / 阿岚').click()
  assert.equal(await name.inputValue(), '林岚音色')
  await name.fill('自定义 名称')
  await role.click()
  await option('周北').click()
  assert.equal(await name.inputValue(), '自定义 名称')
  await capture('manual')
  await dialog.getByRole('button', { name: '改用「周北音色」' }).click()
  assert.equal(await name.inputValue(), '周北音色')
  await role.click()
  await option('手动命名').click()
  assert.equal(await name.inputValue(), '自定义 名称')
  await stored('自定义 名称')

  await open('delayed')
  await name.fill('不能覆盖')
  await page.evaluate(() => window.trimControls.ready())
  await role.waitFor()
  await page.evaluate(() => window.trimControls.refresh())
  await page.waitForFunction(() => window.trimControls.revision() === 2)
  assert.equal(await name.inputValue(), '不能覆盖')
  await name.clear()
  await role.focus()
  await page.keyboard.press('Space')
  await option('张冬曦').waitFor()
  assert.ok(await dialog.locator('audio').evaluate(a => a.paused))
  await page.keyboard.press('Escape')
  await option('张冬曦').waitFor({ state: 'hidden' })
  assert.ok(await dialog.isVisible())
  await role.click()
  await option('张冬曦').click()
  await stored('张冬曦音色')

  await page.setViewportSize({ width: 420, height: 820 })
  await open('long&light')
  await role.click()
  const search = page.locator('.mantine-Combobox-search')
  await search.fill('超长')
  await capture('narrow-menu')
  await page.getByRole('option').filter({ hasText: '超长' }).click()
  const long = await name.inputValue()
  assert.equal(long.length, 90)
  assert.ok(long.endsWith('音色'))
  await capture('narrow')
  await name.fill('手动')
  await role.click()
  await page.getByRole('option').filter({ hasText: '超长' }).click()
  await capture('narrow-manual')
  await stored('手动')
  for (const query of ['empty', 'failed']) {
    await open(query)
    assert.equal(await role.count(), 0)
    await name.fill('只有手动')
    await stored('只有手动')
  }
  console.log('PASS: picked and custom voice names, alias, deduplication, stale library, keyboard, narrow layout and manual-only fallback')
})
