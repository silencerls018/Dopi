import assert from 'node:assert/strict'
import path from 'node:path'

const courtyard = '幻焰堡北院'
const bridge = '东侧石桥'
const versions = [
  { label: '近午夜', scenes: ['12', '15'], evidence: '草丛中三角形石板半露', light: '冷红月光落在荒草上' },
  { label: '午后', scenes: ['19'], evidence: '草丛被拨开露出三角形石板与下沉花岗岩台阶', light: '阳光照在入口边缘' },
  { label: '深夜', scenes: ['27'], evidence: '三角石板已合拢', light: '月光落在铺石上' },
]
const canonical = ({ label }) => courtyard + '（' + label + '）'
const fixture = {
  meta: { title: '北院石阶' }, roles: [], rows: [],
  assets: { 人物资产: [], 道具资产: [], 场景资产: [
    ...versions.map(v => [canonical(v), v.scenes.join('、'), '场景参考图。' + v.evidence + '；' + v.light + '。']),
    [bridge, '15', '灰石拱桥横跨河道。'],
  ] },
  scene_index: [
    { sc: '12', scname: '夜探北院', scenes: [canonical(versions[0])] },
    { sc: '15', scname: '石桥接应', scenes: [canonical(versions[0]), bridge] },
    { sc: '19', scname: '发现地道', scenes: [canonical(versions[1])] },
    { sc: '27', scname: '封住入口', scenes: [canonical(versions[2])] },
  ],
}

/** Open the ordinary native asset library and compare the imported cards by their actual project IDs. */
export async function verifySceneVariants({ app, page, temp, pageErrors }) {
  const created = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const surface = await created
  surface.on('pageerror', error => pageErrors.push(error.message))
  const lib = surface.locator('dialog.drama-workspace')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  await button(lib, '导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles({
    name: '北院石阶.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
  })
  await button(lib, '铺入资产库').click()
  await button(lib, '资产档案').click()
  await button(lib, '总览').click()

  const filters = lib.getByRole('group', { name: '资产分类' })
  const scenes = filters.locator('button[data-category="scene"]')
  const all = filters.locator('button[data-category="all"]')
  const board = lib.getByRole('region', { name: '资产总览', exact: true })
  const family = board.getByRole('group', { name: courtyard + ' · 场景版本', exact: true })
  const cards = board.locator('article.drama-card[data-category="scene"]')
  await family.locator('.drama-name').first().waitFor()
  const stored = await page.evaluate(async () => (await window.oxlycDesktop.dramaAssets.read('drama-ui-test')).document.library.assets)
  const byName = new Map(stored.map(asset => [asset.canonicalName, asset]))
  const idOf = name => 'drama-card-' + byName.get(name).id
  const expectedIds = names => names.map(idOf).sort()
  const cardIds = async () => (await cards.evaluateAll(items => items.map(card => card.id))).sort()
  const count = async (places, variants) => assert.equal(await scenes.locator('small').innerText(), places + ' 处 · ' + variants + ' 版')
  const dismiss = button(lib, '关闭提示')
  if (await dismiss.isVisible()) await dismiss.click()
  assert.equal(await all.getAttribute('aria-pressed'), 'true')
  assert.equal(await all.locator('small').innerText(), '4 项')
  await count(2, 4)
  for (const category of [all, scenes]) {
    await category.click()
    await count(2, 4)
    assert.deepEqual(await cardIds(), expectedIds([...versions.map(canonical), bridge]))
    assert.equal(await family.locator('.drama-scene-family').count(), 3)
    for (const version of versions) {
      const card = family.getByRole('article', { name: courtyard + ' · ' + version.label, exact: true })
      assert.equal(await card.getAttribute('id'), idOf(canonical(version)))
      assert.equal(await card.locator('.drama-scene-family span').innerText(), courtyard)
      assert.equal(await card.locator('.drama-name').innerText(), version.label)
      assert.deepEqual(await card.locator('.drama-scene-evidence li small').allInnerTexts(), ['布景', '光线'])
      assert.deepEqual(await card.locator('.drama-scene-evidence li span').allInnerTexts(), [version.evidence, version.light])
      assert.deepEqual(await card.locator('.drama-tags button:not(.drama-card-read)').allTextContents(), version.scenes)
    }
    assert.equal(await board.getByRole('article', { name: bridge, exact: true }).locator('.drama-scene-family').count(), 0)
  }
  const boardShot = path.join(temp, 'scene-variants-board.png')
  await lib.screenshot({ path: boardShot })

  const search = lib.getByRole('searchbox', { name: '搜索资产' })
  await search.fill(courtyard)
  await count(1, 3)
  await search.fill('石板已合拢')
  assert.deepEqual(await cardIds(), expectedIds([canonical(versions[2])]))
  await count(1, 1)
  await search.fill('')
  const sceneFilter = lib.getByRole('combobox', { name: '筛选场次' })
  await sceneFilter.selectOption('15')
  assert.deepEqual(await cardIds(), expectedIds([canonical(versions[0]), bridge]))
  await count(2, 2)
  await sceneFilter.selectOption('12')
  assert.deepEqual(await cardIds(), expectedIds([canonical(versions[0])]))
  await sceneFilter.selectOption({ index: 0 })
  await count(2, 4)

  await button(family, '查看 ' + courtyard + ' · ' + versions[0].label).click()
  const inspector = lib.locator('.drama-inspector')
  const compare = lib.getByRole('group', { name: '版本', exact: true })
  await compare.waitFor()
  assert.equal(await compare.locator('button.dd-choice').count(), 3)
  for (const version of versions) {
    const pick = button(compare, version.label)
    await pick.click()
    assert.equal(await pick.getAttribute('aria-pressed'), 'true')
    const evidence = await lib.locator('.dd-features').innerText()
    assert.ok(evidence.includes(version.evidence) && evidence.includes(version.light))
    assert.deepEqual(await lib.getByLabel('同场速查', { exact: true }).locator('option').evaluateAll(options =>
      options.map(option => option.value)), version.scenes)
    await button(lib, '管理资产').click()
    assert.equal(await inspector.getByRole('textbox', { name: '资产名称', exact: true }).inputValue(), byName.get(canonical(version)).name)
    assert.deepEqual(await inspector.locator('.inspector-scene-links button').allTextContents(), version.scenes)
    await button(lib, '关闭资产详情').click()
  }
  const detailShot = path.join(temp, 'scene-variants-detail.png')
  await lib.screenshot({ path: detailShot })
  await button(lib, '总览').click()
  assert.equal(await board.locator('.drama-card.is-selected').getAttribute('id'), idOf(canonical(versions.at(-1))))
  assert.equal(await scenes.getAttribute('aria-pressed'), 'true')
  await button(board, '查看 ' + bridge).click()
  await compare.waitFor()
  assert.equal(await compare.locator('button.dd-choice').count(), 1)
  await button(lib, '管理资产').click()
  assert.equal(await inspector.getByRole('textbox', { name: '资产名称', exact: true }).inputValue(), byName.get(bridge).name)
  console.log('Verified scene version groups, source evidence, search, scene filters and detail navigation.', boardShot, detailShot)
}
