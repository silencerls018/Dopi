import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })

async function verifyLayout({ app, surface, form, controls, temp }) {
  const win = await app.browserWindow(surface)
  // Electron captures the full physical window even when the CSS viewport is zoomed.
  const capture = async name => {
    await surface.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))))
    const png = await win.evaluate(async w => (await w.capturePage()).toPNG().toString('base64'))
    writeFileSync(path.join(temp, name), Buffer.from(png, 'base64'))
  }
  for (const [width, height, zoom] of [[800, 560, 1.25], [1280, 760, 1]]) {
    const size = await win.evaluate((w, [x, y, z]) => {
      if (w.isMaximized()) w.unmaximize()
      w.setContentSize(x, y)
      w.webContents.setZoomFactor(z)
      return w.getContentSize()
    }, [width, height, zoom])
    await surface.waitForFunction(({ size, zoom }) => Math.abs(window.innerWidth - size[0] / zoom) < 2 &&
      Math.abs(window.innerHeight - size[1] / zoom) < 2, { size, zoom })
    await capture('manual-asset-' + width + '.png')
    assert.ok(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Manual form fits without horizontal scrolling')
    for (const control of controls) {
      await control.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }))
      const reachable = await control.evaluate(el => {
        const rect = el.getBoundingClientRect()
        const hit = el.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return { hit: el.contains(hit), fits: rect.left >= -1 && rect.right <= el.ownerDocument.defaultView.innerWidth + 1,
          bounds: [rect.x, rect.y, rect.width, rect.height], target: hit?.outerHTML.slice(0, 150) }
      })
      if (!reachable.hit || !reachable.fits) await capture('blocked-' + width + '.png')
      assert.ok(reachable.hit && reachable.fits, 'Unreachable manual asset field at ' + size.join('×') + ': ' + control + ' ' + JSON.stringify(reachable))
    }
    console.log('Verified manual entry layout at', size, zoom)
  }
}

export async function verifyManualAsset({ app, page, native, pageErrors, root, temp, sample }) {
  const read = () => page.evaluate(() => window.oxlycDesktop.dramaAssets.read('drama-ui-test'))
  async function open() {
    const created = native && app.waitForEvent('window')
    await button(page, '全剧资产库').click()
    const surface = created ? await created : page
    if (native) surface.on('pageerror', error => pageErrors.push(error.message))
    const lib = surface.locator('dialog.drama-workspace')
    await lib.waitFor()
    return { surface, lib }
  }
  const { surface, lib } = await open()
  const form = lib.locator('section[aria-label="手动添加资产"]')
  const field = name => form.getByRole('textbox', { name, exact: true })
  const confirm = button(form, '确认添加')
  const inspector = lib.locator('.drama-inspector[aria-label="资产详情"]')
  const closeInspector = button(inspector, '关闭资产详情')
  const asFinal = form.getByRole('checkbox', { name: /设为定稿/ })
  const start = async (category, name) => {
    await button(lib, '添加资产').click()
    await button(form, category).click()
    assert.ok(await confirm.isDisabled())
    assert.ok(!await field('生成提示词').isVisible())
    await field('资产名称').fill(name)
    assert.ok(await confirm.isDisabled(), 'A name alone cannot add an asset without an appearance')
    if (await field('手填场次').isVisible()) {
      await field('手填场次').fill('1-1')
    } else {
      await button(form, '选择所属场次').click()
      await form.getByRole('checkbox', { name: /1-1/ }).check()
      await button(form, '完成选择').click()
    }
    await button(form, '备注').click()
  }
  const picture = async file => {
    await button(form, '选择图片').click()
    const gallery = lib.locator('.drama-asset-gallery')
    await gallery.locator('input[type=file]').setInputFiles(path.join(root, 'resources/window-icons', file))
    await gallery.waitFor({ state: 'detached' })
    await asFinal.waitFor()
    assert.equal(await asFinal.isChecked(), true)
  }
  const save = async () => {
    await confirm.click()
    await inspector.or(form.getByRole('alert')).first().waitFor()
    if (await form.isVisible()) throw Error(await form.innerText())
    await closeInspector.waitFor()
  }
  const portrait = 'Elena Ross'
  const prompt = '清晨窗边，身穿礼服的半身像。'
  const initial = await read()
  assert.equal(initial.document, null)
  await start('角色', portrait)
  await field('造型').fill('礼服')
  await field('生成提示词').fill(prompt)
  await picture('drama-library.png')
  await form.getByText('@' + portrait + '（礼服）', { exact: false }).first().waitFor()
  assert.deepEqual(await read(), initial, 'Selecting an image does not commit a partial asset')
  if (native) await verifyLayout({ app, surface, form, temp,
    controls: [button(form, '角色'), button(form, '更换图片'), field('资产名称'), field('手填场次'), button(form, '备注'),
      field('造型'), field('生成提示词'), asFinal, confirm] })
  else await form.screenshot({ path: path.join(temp, 'manual-asset.png') })
  await save()
  await inspector.getByText(/已定稿/).first().waitFor()
  const saved = await read()
  assert.equal(saved.document.library.assets.length, 1)
  const [character] = saved.document.library.assets
  assert.equal(character.category, 'character')
  assert.equal(character.subject, portrait)
  assert.equal(character.variant, '礼服')
  assert.equal(character.prompt, prompt)
  assert.deepEqual(character.usages.map(row => row.sceneId), ['1-1'])
  assert.deepEqual(saved.document.library.scenes.map(row => row.id), ['1-1'])
  const approved = saved.document.generation[character.id]
  assert.equal(approved.status, 'ready')
  assert.ok(approved.selected.mediaKey)
  assert.deepEqual(approved.history.map(image => image.mediaKey), [approved.selected.mediaKey])
  await closeInspector.click()

  await start('角色', portrait)
  await field('造型').fill('礼服')
  await form.getByRole('alert').filter({ hasText: '已有同名资产' }).waitFor()
  assert.ok(await confirm.isDisabled())
  await surface.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })
  assert.deepEqual(await read(), saved, 'A duplicate must not overwrite the original image or prompt')

  await start('场景', '会客厅')
  await field('版本').fill('清晨')
  await save()
  await button(inspector, '添加候选图').waitFor()
  await closeInspector.click()
  await start('道具', '烫金请柬')
  await picture('cthink.png')
  await asFinal.uncheck()
  await save()
  await closeInspector.click()
  const beforeClose = await read()
  const { library, generation } = beforeClose.document
  assert.equal(library.assets.length, 3)
  assert.ok(library.assets.some(a => a.category === 'scene' && a.subject === '会客厅' && a.variant === '清晨'))
  const prop = library.assets.find(a => a.category === 'prop' && a.name === '烫金请柬')
  assert.ok(prop)
  assert.equal(generation[prop.id].status, 'review')
  assert.ok(!generation[prop.id].selected && generation[prop.id].history.length === 1)
  assert.deepEqual(generation[character.id], approved)

  if (native) {
    const win = await app.browserWindow(surface)
    await Promise.all([surface.waitForEvent('close'), win.evaluate(window => window.close())])
  } else {
    await button(lib, '关闭全剧资产库').click()
    await lib.waitFor({ state: 'detached' })
  }
  const { lib: reopened } = await open()
  const cards = reopened.locator('.drama-card[data-category]')
  await cards.nth(2).waitFor()
  assert.equal(await cards.count(), 3)
  const characterCard = cards.filter({ hasText: portrait })
  await characterCard.locator('.drama-art img').evaluate(image => image.decode())
  assert.match(await characterCard.innerText(), /已定稿/)
  assert.deepEqual(await read(), beforeClose)
  console.log('Verified offline manual assets from an empty library, duplicate rejection, final and candidate images, and reopen.', temp)

  const importScript = async () => {
    await reopened.locator('.drama-management > summary').click()
    await button(reopened, '导入已有工作稿').click()
    await reopened.locator('.drama-file input').setInputFiles({
      name: '候车室.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)),
    })
    await button(reopened, '铺入资产库').click()
    await reopened.locator('.drama-shade').waitFor({ state: 'hidden' })
  }
  await importScript()
  const imported = (await read()).document
  assert.deepEqual(imported.library.scenes.map(row => [row.id, row.name]), sample.scene_index.map(row => [row.sc, row.scname]))
  for (const old of library.assets) {
    const retained = imported.library.assets.find(asset => asset.id === old.id && !asset.archived)
    assert.equal(retained?.prompt, old.prompt, 'Script import must preserve ' + old.name)
    assert.deepEqual(retained.usages.map(row => row.sceneId), ['1-1'])
    assert.deepEqual(imported.generation[old.id], generation[old.id])
  }
  const filter = reopened.getByRole('combobox', { name: '筛选场次' })
  await filter.selectOption('1-2')
  await button(reopened, '添加资产').click()
  const scopedForm = reopened.locator('section[aria-label="手动添加资产"]')
  await button(scopedForm, '道具').click()
  await button(scopedForm, '选择所属场次').click()
  assert.ok(await scopedForm.getByRole('checkbox', { name: /1-2/ }).isChecked())
  assert.ok(!await scopedForm.getByRole('checkbox', { name: /1-1/ }).isChecked())
  await button(scopedForm, '完成选择').click()
  await scopedForm.getByRole('textbox', { name: '资产名称', exact: true }).fill('纸灯笼')
  await button(scopedForm, '确认添加').click()
  await button(reopened, '关闭资产详情').click()
  const lantern = cards.filter({ hasText: '纸灯笼' })
  await lantern.waitFor()
  assert.deepEqual(await lantern.locator('.drama-tags button').allTextContents(), ['1-2'])
  await filter.selectOption('1-1')
  await lantern.waitFor({ state: 'hidden' })
  await importScript()
  const after = (await read()).document
  const added = after.library.assets.filter(a => a.name === '纸灯笼' && !a.archived)
  assert.equal(added.length, 1)
  assert.deepEqual(added[0].usages.map(usage => usage.sceneId), ['1-2'])
  assert.deepEqual(after.generation[character.id], approved)
  console.log('Verified script import preserves prior manual assets and reimport retains a scene-specific prop once.')

  await button(reopened, '按场制作').click()
  const selection = reopened.getByRole('combobox', { name: '制作场次' })
  await selection.selectOption('1-2')
  const roster = reopened.getByRole('region', { name: '本场素材', exact: true })
  await button(roster, '添加资产').click()
  await button(scopedForm, '角色').click()
  await scopedForm.getByRole('textbox', { name: '资产名称', exact: true }).fill('夜班站长')
  await button(scopedForm, '选择所属场次').click()
  assert.ok(await scopedForm.getByRole('checkbox', { name: /1-2/ }).isChecked())
  await scopedForm.getByRole('checkbox', { name: /1-1/ }).check()
  await scopedForm.screenshot({ path: path.join(temp, 'manual-asset-scenes.png') })
  await button(scopedForm, '完成选择').click()
  await button(scopedForm, '确认添加').click()
  await button(reopened, '关闭资产详情').click()
  assert.equal(await selection.inputValue(), '1-2')
  await button(roster, '查看 夜班站长').waitFor()
  await selection.selectOption('1-1')
  await button(roster, '查看 夜班站长').waitFor()
  await button(reopened, '资产列表').click()
  await filter.selectOption('')
  const shared = cards.filter({ hasText: '夜班站长' })
  await shared.waitFor()
  assert.deepEqual(await shared.locator('.drama-tags button').allTextContents(), ['1-1', '1-2'])
  for (const id of ['1-1', '1-2']) {
    await filter.selectOption(id)
    await shared.waitFor()
    assert.equal(await shared.count(), 1)
  }
  console.log('Verified adding a character from scene production appears once in each selected scene and in script order.')
}
