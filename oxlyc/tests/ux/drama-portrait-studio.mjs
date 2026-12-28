import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { wardrobeLibrary, verifyWardrobeContext } from './drama-wardrobe-context.mjs'

// Three unfinished, linked looks share a character.
export function portraitLibrary() {
  const { importDramaMasterTable } = createRequire(import.meta.url)('../../dist-electron/shared/drama/model.js')
  const name = '伊森·科尔'
  const looks = [
    [name, '1-1', '初见', '日常造型'],
    [name + '（床上·赤膊）', '2-1', '卧室', '赤膊，坐在床上。'],
    [name + '（赤膊工装裤）', '2-1', '卧室', '赤膊，深色工装裤。'],
    [name + '（风衣）', '2-2', '街道', '保留工装裤，外搭深灰色长风衣，衣摆有雨水浸湿的痕迹。'],
  ]
  const library = importDramaMasterTable({
    meta: { title: '角色造型验收' }, roles: [{ key: 'ETHAN', name, type: '主角' }],
    assets: { 人物资产: looks.map(([asset, sc]) => [asset, sc, '']), 场景资产: [], 道具资产: [] },
    scene_index: [looks[0], looks[1], looks[3]].map(([, sc, scname]) => ({ sc, scname })),
    rows: looks.map(([asset, sc, scname, fit]) => ({
      role_key: 'ETHAN', asset, sc, scname, fit, state: '无', scenes: [], props: [],
    })),
    look_edits: Object.fromEntries(looks.slice(2).map(([asset], i) => [asset, { source_asset: looks[i + 1][0] }])),
  }, undefined, true)
  const [final, ...chain] = looks.map(([name]) => library.assets.find(asset => asset.canonicalName === name))
  assert.ok(final && chain.every(asset => asset && asset.subjectId === final.subjectId))
  assert.equal(chain[1].dependencies[0].sourceId, chain[0].id)
  assert.equal(chain[2].dependencies[0].sourceId, chain[1].id)
  return { library, final, chain }
}

export function studioControls(plan) {
  const dialog = plan.page().locator('.drama-batch-sheet.is-studio .studio-picker-dialog[open]')
  const source = plan.getByRole('button', { name: /写词方式/u })
  const writer = plan.getByRole('button', { name: /写词模型/u })
  const preview = plan.getByRole('button', { name: /^(?:写词并预览 · \d+ 项|预览提示词)$/u })
  const open = async trigger => {
    await trigger.click()
    await dialog.waitFor()
    return dialog
  }
  const closePicker = async () => {
    await dialog.getByRole('button', { name: /^关闭\s*写词(?:方式|模型)$/u }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const choose = async (name, options = {}) => {
    await open(source)
    await dialog.getByRole('radio', { name, exact: true, ...options }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const checkSource = async name => {
    await open(source)
    assert.ok(await dialog.getByRole('radio', { name, exact: true }).isChecked(), name)
    await closePicker()
  }
  const saved = plan.locator('.studio-saved')
  const openSaved = () => saved.waitFor({ state: 'visible' })
  return { source, writer, preview, dialog, choose, checkSource, closePicker, saved, openSaved,
    openSource: () => open(source), openWriter: () => open(writer) }
}

async function seedStudio(page, root, fixture) {
  const { library, final, chain } = fixture
  const file = process.env.DOPI_STUDIO_IMAGE || path.join(root, 'resources/onboarding-demo/robot.jpg')
  const ext = path.extname(file).toLowerCase()
  const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[ext]
  assert.ok(mime, 'DOPI_STUDIO_IMAGE must be a JPEG, PNG or WebP image')
  const data = 'data:' + mime + ';base64,' + readFileSync(file).toString('base64')
  const projectId = 'drama-ui-test'
  const read = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, projectId)
  const url = await page.evaluate(async ({ projectId, library, finalId, ext, data }) => {
    const api = window.oxlycDesktop.dramaAssets
    const { entries } = await api.listWritingSkills(projectId)
    const writer = entries.find(skill => skill.name === 'cinematic-director' && skill.sourceType === 'folder')
    if (!writer) throw Error('Missing test writing Skill')
    await api.setWritingDefault(projectId, writer.id)
    const selected = await api.image(projectId, '定稿' + ext, data)
    const generation = { [finalId]: { status: 'ready', selected, history: [selected] } }
    const role = library.assets.find(asset => asset.id === finalId)
    const other = { ...role, id: 'portrait-alternate', name: role.name + ' · 横版', canonicalName: role.canonicalName + '（横版）',
      isLead: false, usages: [], dependencies: [{ sourceId: role.id, sourceName: role.canonicalName, editPrompt: '' }] }
    const sample = document.createElement('canvas')
    sample.width = 400
    sample.height = 300
    const context = sample.getContext('2d')
    context.fillStyle = '#425774'
    context.fillRect(0, 0, 400, 300)
    context.fillStyle = '#fff'
    context.font = '56px sans-serif'
    context.fillText('4 : 3', 142, 168)
    const alternate = await api.image(projectId, '横版.png', sample.toDataURL())
    library.assets.push(other)
    generation[other.id] = { status: 'ready', selected: alternate, history: [alternate] }
    const saved = await api.write(projectId, 0, { version: 1, library, layout: {}, generation })
    if (!saved.ok) throw Error('Failed to seed the isolated portrait studio')
    return selected.url
  }, { projectId, library, finalId: final.id, ext, data })
  return { read, url, chain }
}

export async function verifyPortraitStudio({ app, page, root, temp, pageErrors }) {
  const wardrobe = process.argv.includes('--wardrobe-context')
  const { read, url, chain } = await seedStudio(page, root, wardrobe ? wardrobeLibrary() : portraitLibrary())
  const before = await read()
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await opened
  child.on('pageerror', error => pageErrors.push(error.message))
  child.setDefaultTimeout(15000)
  const lib = child.locator('dialog.drama-workspace')
  const sheet = lib.locator('.drama-batch-sheet.is-studio')
  const reference = sheet.locator('.studio-reference')
  const settings = sheet.locator('.studio-controls')
  const { source, writer, preview, dialog, openSource, openWriter, choose } = studioControls(sheet)
  const capture = async label => {
    const file = path.join(temp, 'portrait-studio-' + label + '.png')
    await child.screenshot({ path: file, animations: 'disabled' })
    console.log('Studio screenshot:', file)
  }
  const checkLayout = async (label, width, height) => {
    await child.setViewportSize({ width, height })
    await sheet.evaluate(async el => {
      await document.fonts.ready
      for (const part of el.querySelectorAll('.drama-batch-body, .studio-controls, .studio-reference')) part.scrollTop = 0
      await new Promise(resolve => requestAnimationFrame(resolve))
    })
    const left = await reference.boundingBox()
    const right = await settings.boundingBox()
    assert.ok(left && right)
    if (width >= 1200) {
      assert.ok(left.x + left.width <= right.x + 1, 'Reference to the left of settings')
      const directions = settings.getByRole('textbox', { name: /^本次造型要求 · /u })
      const rows = await directions.evaluate(el => {
        const css = getComputedStyle(el)
        const usable = el.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)
        return (usable + 1) / parseFloat(css.lineHeight)
      })
      assert.ok(rows >= 2, 'Studio directions expose only ' + rows.toFixed(1) + ' lines')
    }
    for (const part of [sheet, sheet.locator('.drama-batch-body'), reference, settings]) {
      assert.ok(await part.evaluate(el => el.scrollWidth <= el.clientWidth + 1), label + ' overflows ' + part)
    }
    assert.ok(await preview.evaluate(button => {
      const r = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), label + ' primary action is obscured')
    await capture(label)
  }
  const count = async n => {
    await sheet.locator('.studio-count').filter({ hasText: '本次 ' + n + ' 项' }).waitFor()
    await sheet.getByRole('button', { name: '写词并预览 · ' + n + ' 项', exact: true }).waitFor()
  }
  const wide = { width: 1440, height: 960 }
  try {
    await child.setViewportSize(wide)
    if (wardrobe) {
      await verifyWardrobeContext({ app, lib, sheet, chain, url, capture, controls: studioControls(sheet) })
      const after = await read()
      assert.deepEqual(after.library.assets, before.library.assets)
      assert.deepEqual(after.generation, before.generation)
      assert.deepEqual(after.preparedImageWritingBySkill, before.preparedImageWritingBySkill)
      assert.deepEqual(await app.evaluate(() => globalThis.lookDraftCalls ?? []), [])
      console.log('Verified editable wardrobe text, per-look drafts across reopen and restore, one explicit Codex recommendation via fixture, option switching and photo, without image tasks or edits to the asset card.')
      return
    }
    const target = chain.at(-1).name
    await lib.getByRole('searchbox', { name: '搜索资产', exact: true }).fill(target)
    await lib.getByRole('button', { name: '查看 ' + target, exact: true }).click()
    await lib.getByRole('button', { name: '生成图片', exact: true }).click()
    await count(3)
    await source.waitFor()
    await writer.waitFor()
    assert.equal(await source.getAttribute('aria-expanded'), 'false')
    assert.equal(await writer.getAttribute('aria-expanded'), 'false')
    assert.equal(await dialog.count(), 0)
    await openWriter()
    await dialog.getByRole('group', { name: '写词智能体', exact: true }).getByRole('button', { name: /Codex/ }).click()
    await dialog.getByRole('group', { name: '本次智能体模型', exact: true }).getByRole('button', { name: /codex fixture/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.match(await writer.innerText(), /Codex · codex fixture/u)
    await settings.locator('.node-inline-composer__model').click()
    const popovers = lib.locator('.drama-parameter-popovers')
    await popovers.getByRole('option', { name: /参数验收 Lib Image/ }).click()
    const same = reference.getByRole('group', { name: '同角色定稿', exact: true })
    const photo = same.getByRole('img')
    await photo.evaluate(img => img.decode())
    assert.equal(await photo.getAttribute('src'), url)
    const direct = sheet.getByRole('button', { name: '按原文直接生成', exact: true })
    await direct.waitFor()
    assert.ok(await direct.isDisabled(), 'Direct editing cannot launch the prerequisite jobs')
    await checkLayout('wide', wide.width, wide.height)
    for (const group of ['ratio', 'resolution', 'count']) {
      const output = settings.locator('[data-inline-output="' + group + '"]')
      const panel = popovers.locator('[data-generation-parameter-panel]')
      await output.click()
      await panel.waitFor()
      assert.equal(await output.getAttribute('aria-expanded'), 'true')
      await child.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
      assert.equal(await output.getAttribute('aria-expanded'), 'false')
    }
    await sheet.getByRole('button', { name: '查看顺序', exact: true }).click()
    const order = child.getByRole('dialog', { name: '制作顺序', exact: true })
    await order.waitFor()
    const steps = order.getByRole('listitem')
    assert.equal(await steps.count(), chain.length)
    for (const [index, asset] of chain.entries()) assert.ok((await steps.nth(index).innerText()).includes(asset.name))
    await capture('order')
    await child.keyboard.press('Escape')
    await order.waitFor({ state: 'hidden' })
    await openSource()
    await dialog.getByRole('radio', { name: 'cinematic-director', exact: true }).waitFor()
    await capture('source')
    await child.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await openWriter()
    await dialog.getByRole('group', { name: '文本模型 API', exact: true }).waitFor()
    await capture('writer')
    await dialog.getByRole('button', { name: '关闭写词模型', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await same.getByRole('button', { name: '放大查看参考图', exact: true }).click()
    const viewer = child.getByRole('dialog', { name: /^查看大图 · /u })
    await viewer.waitFor()
    await child.keyboard.press('Escape')
    await viewer.waitFor({ state: 'hidden' })
    await count(3)
    assert.equal(await same.getByText('用作本次底图', { exact: true }).count(), 0)
    const thumbs = same.locator('.portrait-thumbnails button')
    const aspect = settings.locator('[data-inline-output="ratio"]')
    const waitForRatio = async ratio => aspect.filter({ hasText: ratio }).waitFor()
    const pictureRatio = await photo.evaluate(img => img.naturalWidth / img.naturalHeight)
    const closest = ['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '1:2', '2:1', '5:4', '4:5', '21:9', '9:21']
      .map(label => { const [w, h] = label.split(':'); return { label, distance: Math.abs(Math.log(w / h / pictureRatio)) } })
      .sort((a, b) => a.distance - b.distance)[0].label
    assert.equal(await thumbs.count(), 2)
    assert.equal(await same.locator('.portrait-thumbnails [aria-pressed=true]').count(), 0)
    await waitForRatio('9:16')
    await thumbs.nth(1).click()
    await count(1)
    await waitForRatio('4:3')
    assert.equal(await thumbs.nth(1).getAttribute('aria-pressed'), 'true')
    await capture('landscape')
    await thumbs.first().click()
    await waitForRatio(closest)
    assert.equal(await thumbs.first().getAttribute('aria-pressed'), 'true')
    await reference.getByRole('button', { name: '恢复关联底图', exact: true }).click()
    await count(3)
    await waitForRatio('9:16')
    await photo.click()
    await count(1)
    await waitForRatio(closest)
    const image = reference.getByRole('img', { name: /当前原型图/u })
    await image.evaluate(img => img.decode())
    assert.equal(await image.getAttribute('src'), url)
    await checkLayout('selected', wide.width, wide.height)
    const direction = settings.locator('.studio-outfit textarea')
    await direction.fill('把这个人物的帽子摘了')
    assert.ok(await direct.isEnabled())
    assert.ok(await direct.evaluate(el => el.classList.contains('primary')))
    assert.equal(await settings.locator('textarea').count(), 1)
    await capture('direct')
    await direction.fill('  ')
    assert.ok(await direct.isDisabled())
    await settings.getByRole('button', { name: '恢复原文', exact: true }).click()
    await checkLayout('laptop', 1024, 768)
    await checkLayout('compact', 740, 700)
    await child.setViewportSize(wide)
    const manual = closest === '3:4' ? '2:3' : '3:4'
    await aspect.click()
    const panel = popovers.locator('[data-generation-parameter-panel]')
    await panel.getByRole('button', { name: manual, exact: true }).click()
    if (await panel.isVisible()) await child.keyboard.press('Escape')
    await waitForRatio(manual)
    await choose('直接使用资产卡现有提示词')
    await waitForRatio(manual)
    const positive = settings.getByRole('textbox', { name: /^本次生图提示词 · /u })
    assert.match(await positive.inputValue(), /风衣/u)
    assert.equal(await settings.getByRole('textbox', { name: '成品提示词', exact: true }).count(), 0)
    await preview.click()
    const editor = settings.getByRole('textbox', { name: '成品提示词', exact: true })
    const original = await editor.inputValue()
    assert.match(original, /风衣/u)
    const reviewedImage = reference.getByRole('img', { name: /参考预览/u })
    await reviewedImage.evaluate(img => img.decode())
    assert.equal(await reviewedImage.getAttribute('src'), url)
    assert.equal(await settings.locator('.batch-reference-summary').count(), 0)
    await capture('preview')
    await editor.fill('')
    assert.ok(await sheet.getByRole('button', { name: '确认生成 1 项', exact: true }).isDisabled())
    await editor.fill('风衣领口沾有雨水。')
    assert.ok(await sheet.getByRole('button', { name: '确认生成 1 项', exact: true }).isEnabled())
    await settings.getByRole('button', { name: '恢复原文', exact: true }).click()
    assert.equal(await editor.inputValue(), original)
    await sheet.getByRole('button', { name: '返回调整', exact: true }).click()
    await waitForRatio(manual)
    await thumbs.nth(1).click()
    await waitForRatio('4:3')
    await choose('跟随项目')
    await reference.getByRole('button', { name: '恢复关联底图', exact: true }).click()
    await count(3)
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await sheet.waitFor({ state: 'hidden' })
    const after = await read()
    assert.deepEqual(after.library.assets, before.library.assets)
    assert.deepEqual(after.generation, before.generation)
    assert.deepEqual(after.preparedImageWritingBySkill, before.preparedImageWritingBySkill)
    assert.deepEqual(await app.evaluate(() => globalThis.lookDraftCalls ?? []), [])
    console.log('Verified zoom, thumbnail and main-image selection, source ratio, manual ratio through preview, 3 → 1 → 3 looks and unchanged project data.')
  } catch (error) {
    await capture('failure').catch(() => {})
    console.error((await child.locator('body').innerText().catch(() => '')).slice(-1800))
    throw error
  }
}
