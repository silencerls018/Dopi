import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

// Older analysis-only projects have clothing facts in fit/state, without a prepared prompt.
export function wardrobeLibrary() {
  const { importDramaMasterTable } = createRequire(import.meta.url)('../../dist-electron/shared/drama/model.js')
  const base = '林岚'
  const linked = base + '（室内）'
  const shirt = base + '（男士工装衬衫）'
  const leaving = base + '（外出服与高跟鞋）'
  const afterRain = base + '（雨停后换装）'
  const unknown = base + '（外出造型）'
  const owner = '伊森·科尔'
  const looks = [
    [base, '1-1', '剧本未交代'],
    [linked, '2-1', '室内造型'],
    [shirt, '2-1', '在原有衣着外披上伊森的工装衬衫。', '有｜披上伊森的工装衬衫。'],
    [leaving, '2-1', '换回来时的衣服，穿高跟鞋。外衣款式剧本未交代。', '有｜女律师，换回自己的外衣，穿上高跟鞋。'],
    [afterRain, '2-1', '服装款式未交代，穿高跟鞋。', '有｜刚脱下外套。'],
    [unknown, '2-1', '服装款式未交代'],
    [owner, '2-1', '穿工装裤。', '有｜机械师，手套沾油。'],
  ]
  const library = importDramaMasterTable({
    meta: { title: '角色服装验收' },
    roles: [{ key: 'LIN', name: base, type: '主角' }, { key: 'ETHAN', name: owner, type: '主角' }],
    assets: { 人物资产: looks.map(([asset, sc]) => [asset, sc, '']), 场景资产: [], 道具资产: [] },
    scene_index: [{ sc: '1-1', scname: '街道' }, { sc: '2-1', scname: '修理厂' }],
    rows: looks.map(([asset, sc, fit, state = '无']) => ({
      role_key: asset === owner ? 'ETHAN' : 'LIN', asset, sc,
      scname: sc === '1-1' ? '街道' : asset === leaving ? '修理厂 · 会谈结束，准备离开' : '修理厂',
      fit, state, scenes: [], props: [],
    })),
    look_edits: {
      [linked]: { source_asset: base },
      [shirt]: { source_asset: linked, edit_kind: 'wardrobe' },
      [leaving]: { source_asset: linked, edit_kind: 'wardrobe' },
      [unknown]: { source_asset: linked, edit_kind: 'wardrobe' },
      [afterRain]: { source_asset: linked, edit_kind: 'wardrobe', changes: '脱下外套，穿高跟鞋。',
        outfit_suggestions: ['烟灰色修身西装套裙', '浅棕色针织连衣裙', '象牙白衬衣配及膝裙'] },
    },
  }, undefined, true)
  const [final, source, ...chain] = [base, linked, shirt, leaving, afterRain, unknown].map(name => library.assets.find(a => a.canonicalName === name))
  for (const look of chain) {
    assert.equal(look.prompt, '')
    assert.equal(look.dependencies[0].sourceId, source.id)
    assert.equal(look.dependencies[0].editKind, 'wardrobe')
    assert.equal(look.dependencies[0].editPrompt, look.canonicalName === afterRain ? '脱下外套，穿高跟鞋。' : '')
  }
  return { library, final, chain }
}

export async function verifyWardrobeContext({ app, lib, sheet, chain, url, capture, controls }) {
  const { preview, openWriter, dialog, writer } = controls
  const settings = sheet.locator('.studio-controls')
  const field = settings.locator('.studio-outfit textarea')
  const direct = sheet.getByRole('button', { name: '按原文直接生成', exact: true })
  const warning = settings.locator('.studio-outfit').getByRole('status').filter({ hasText: '服装参考图' })
  const ready = async () => {
    await direct.and(sheet.locator('button:enabled')).waitFor()
    await preview.and(sheet.locator('button:enabled')).waitFor()
  }
  const open = async asset => {
    const inspector = lib.getByRole('button', { name: '关闭资产详情' })
    if (await inspector.isVisible()) await inspector.click()
    await lib.getByRole('searchbox', { name: '搜索资产', exact: true }).fill(asset.name)
    await lib.getByRole('button', { name: '查看 ' + asset.name, exact: true }).click()
    await lib.getByRole('button', { name: '生成图片', exact: true }).click()
    await writer.waitFor()
    await openWriter()
    await dialog.getByRole('group', { name: '写词智能体', exact: true }).getByRole('button', { name: /Codex/ }).click()
    await dialog.getByRole('group', { name: '本次智能体模型', exact: true }).getByRole('button', { name: /codex fixture/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    await settings.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收 Lib Image/ }).click()
    const prior = await field.inputValue()
    const photo = sheet.getByRole('img', { name: /同角色定稿/u })
    assert.equal(await photo.getAttribute('src'), url)
    await photo.click()
    const selected = sheet.getByRole('img', { name: /当前原型图/u })
    await selected.evaluate(img => img.decode())
    assert.equal(await selected.getAttribute('src'), url)
    assert.equal(await field.inputValue(), prior)
    return prior
  }
  const close = async () => {
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await sheet.waitFor({ state: 'hidden' })
  }
  const shirt = await open(chain[0])
  assert.match(shirt, /披上.*男士工装衬衫/u)
  assert.doesNotMatch(shirt, /伊森|工装裤/u)
  assert.equal(await settings.locator('.outfit-choices').count(), 0)
  await ready()
  await capture('wardrobe-shirt')
  await close()

  const marker = '「请补充服装」'
  const choices = settings.locator('.outfit-choices button[data-outfit-choice]')
  const ask = settings.getByRole('button', { name: 'AI 推荐搭配', exact: true })
  const restore = settings.getByRole('button', { name: '恢复原文', exact: true })
  const missing = async () => {
    await warning.waitFor()
    assert.equal(await field.getAttribute('aria-invalid'), 'true')
    assert.ok(await direct.isDisabled())
    assert.ok(await preview.isDisabled())
  }
  const checkMarker = async () => {
    await missing()
    assert.equal(await field.inputValue(), marker)
    await ask.waitFor()
    assert.ok(await ask.isEnabled())
  }
  const selectRange = async (from, to = from) => {
    await field.focus()
    await field.evaluate((input, bounds) => input.setSelectionRange(...bounds), [from, to])
  }
  const replaceText = async (part, replacement) => {
    const prior = await field.inputValue()
    const start = prior.indexOf(part)
    assert.ok(start >= 0, 'Expected editable text: ' + part)
    await selectRange(start, start + part.length)
    await field.pressSequentially(replacement)
    const expected = prior.replace(part, replacement)
    assert.equal(await field.inputValue(), expected)
    return expected
  }
  const clear = async () => {
    await field.press('ControlOrMeta+a')
    await field.press('Delete')
    assert.equal(await field.inputValue(), '')
  }
  // A real suggested instruction must be removable even with the caret after its last character.
  assert.equal(await open(chain[3]), marker)
  await checkMarker()
  await capture('wardrobe-marker')
  await selectRange(marker.length)
  await field.press('Backspace')
  assert.equal(await field.inputValue(), '')
  await field.pressSequentially('把这个人物的帽子摘了')
  assert.equal(await field.inputValue(), '把这个人物的帽子摘了')
  await ready()
  await capture('wardrobe-typed')
  await clear()
  await close()
  assert.equal(await open(chain[3]), '', 'An intentional empty draft must not reinsert the marker')
  await missing()
  await restore.click()
  await checkMarker()
  await replaceText(marker, '改穿绿色针织衫')
  await ready()
  await restore.click()
  await checkMarker()
  await close()

  const leaving = await open(chain[1])
  assert.equal(leaving, '沿用图1的角色和构图，仅调整衣装。换上「请补充服装」，穿高跟鞋。')
  const choose = async (option, expected) => {
    await option.click()
    await ready()
    await warning.waitFor({ state: 'hidden' })
    assert.equal(await field.inputValue(), leaving.replace(marker, expected))
    assert.equal(await option.getAttribute('aria-pressed'), 'true')
  }
  const reset = async () => {
    await restore.click()
    assert.equal(await field.inputValue(), leaving)
    await missing()
  }
  await missing()
  await ask.waitFor()
  assert.equal(await choices.count(), 0, 'Do not fill the panel with generic outfits before a request')
  await capture('wardrobe-missing')
  assert.deepEqual(await app.evaluate(() => globalThis.lookDraftCalls ?? []), [])

  const slotStart = leaving.indexOf(marker)
  for (const [key, offset] of [['Backspace', marker.length], ['Delete', 0]]) {
    await selectRange(slotStart + offset)
    await field.press(key)
    assert.equal(await field.inputValue(), leaving.replace('换上' + marker + '，', ''))
    await ready()
    await warning.waitFor({ state: 'hidden' })
    await reset()
  }
  await clear()
  await field.pressSequentially('把这个人物的帽子摘了')
  assert.equal(await field.inputValue(), '把这个人物的帽子摘了')
  await ready()
  await reset()

  // Close immediately after a second edit, visit another look of this person, and continue the draft.
  const first = await replaceText(marker, '米白色真丝衬衫配深灰色直筒长裤')
  const second = await replaceText('米白色', '浅蓝色')
  assert.equal(second, first.replace('米白色', '浅蓝色'))
  await close()
  assert.equal(await open(chain[0]), shirt, 'Draft must not leak into another look of this character')
  await close()
  assert.equal(await open(chain[1]), second, 'Latest edit should survive closing the studio')
  await ready()
  await capture('wardrobe-reopened')
  const revised = await replaceText('高跟鞋', '黑色高跟鞋')
  await close()
  assert.equal(await open(chain[1]), revised, 'Known script requirements are editable too')
  await reset()
  await close()
  assert.equal(await open(chain[1]), leaving, 'Restore must also remove the saved override')
  await missing()
  await ask.waitFor()
  assert.deepEqual(await app.evaluate(() => globalThis.lookDraftCalls ?? []), [])

  // Allow one request through the real native Codex adapter to the offline app-server.
  const generated = ['海军蓝翻领收腰连衣裙', '烟灰色羊毛西装套裙', '米白色褶裥衬衫配炭黑长裤']
  await app.evaluate((_, outfits) => { globalThis.wardrobeAdvice = { armed: true, calls: 0, outfits } }, generated)
  await ask.click()
  const suggested = choices.filter({ hasText: generated[1] })
  await suggested.waitFor()
  assert.equal(await choices.count(), generated.length)
  for (const description of generated) assert.equal(await choices.filter({ hasText: description }).count(), 1)
  assert.equal(await field.inputValue(), leaving, 'Recommendations must not be silently adopted')
  await missing()
  await capture('wardrobe-options')
  await choose(suggested, generated[1])
  await capture('wardrobe-selected')
  await choose(choices.filter({ hasText: generated[0] }), generated[0])
  assert.equal(await suggested.getAttribute('aria-pressed'), 'false')
  await reset()

  await replaceText(marker, '米白色亚麻连衣裙')
  await ready()
  await warning.waitFor({ state: 'hidden' })
  assert.equal(await field.inputValue(), leaving.replace(marker, '米白色亚麻连衣裙'))
  await capture('wardrobe-complete')
  await reset()
  // Use the fixture's second approved image to supply the clothes. The shoes must survive.
  await settings.getByRole('button', { name: '添加服装参考图', exact: true }).click()
  await settings.getByRole('option', { name: /横版/u }).click()
  await sheet.getByRole('button', { name: '直接换装', exact: true }).and(sheet.locator('button:enabled')).waitFor()
  await warning.waitFor({ state: 'hidden' })
  assert.match(await field.inputValue(), /高跟鞋/u)
  assert.ok(!(await field.inputValue()).includes(marker))
  await settings.getByRole('button', { name: '移除服装图', exact: true }).click()
  await missing()
  assert.equal(await field.inputValue(), leaving)
  await close()
  const stored = await open(chain[2])
  await missing()
  assert.equal(stored, '脱下外套，换上「请补充服装」，穿高跟鞋。')
  assert.deepEqual(await choices.allTextContents(), chain[2].outfitSuggestions)
  assert.ok(await settings.getByText('AI 推测', { exact: true }).isVisible())
  assert.equal(await field.inputValue(), stored)
  await capture('wardrobe-initial')
  await choices.nth(1).click()
  await ready()
  assert.equal(await field.inputValue(), '脱下外套，换上' + chain[2].outfitSuggestions[1] + '，穿高跟鞋。')
  await restore.click()
  await missing()
  assert.equal(await field.inputValue(), stored)
  assert.deepEqual(await choices.allTextContents(), chain[2].outfitSuggestions)
  await close()
  assert.equal(await app.evaluate(() => globalThis.wardrobeAdvice.calls), 1)
}
