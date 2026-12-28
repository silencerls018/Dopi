// node tests/ux/drama-dossier-desktop.e2e.mjs --skill-layout [--light]
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const sample = 'dopi-video-node-canvas-v4-8'
const folder = profile => path.join(profile, 'picker-fixtures')
function addWriter(profile, name) {
  const dir = path.join(folder(profile), name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'SKILL.md'), ['---', 'name: ' + name, 'description: 仅用于界面测试。', '---', '保留角色造型。'].join('\n'))
}
export function seedPickerDirectory(profile) {
  addWriter(profile, sample)
  writeFileSync(path.join(profile, 'drama-writing-directory.json'), JSON.stringify({ directory: folder(profile) }))
}

export async function verifyWritingPickerLayout({ app, child, lib, capture, projectId, userData }) {
  const frame = () => child.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const win = await app.browserWindow(child)
  const parent = await app.firstWindow()
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const all = lib.locator('.drama-studio-skills .studio-picker-row')
  const menu = lib.locator('dialog.studio-picker-dialog[open]:has(.writing-skill-cards)')
  const list = menu.locator('.writing-skill-choices')
  const rows = list.locator('.writing-skill-row')
  const quick = lib.locator('.drama-studio-choices button strong')
  const current = lib.locator('.drama-studio-choices button[aria-pressed=true] strong')
  const selected = list.locator('.writing-skill-row[data-selected]')
  const names = () => rows.locator('strong').allTextContents()
  const row = name => rows.filter({ has: child.getByText(name, { exact: true }) })
  async function resize(width, height, zoom) {
    await win.evaluate((w, [x, y, z]) => {
      if (w.isMaximized()) w.unmaximize()
      w.setContentSize(x, y)
      w.webContents.setZoomFactor(z)
    }, [width, height, zoom])
    await child.waitForFunction(w => Math.abs(innerWidth - w) < 5, width / zoom)
    await frame()
  }
  async function checkRows(file, long = false) {
    await frame()
    await capture(file, await menu.boundingBox())
    const report = await menu.evaluate(el => {
      const issues = []
      const box = el.getBoundingClientRect()
      const close = el.querySelector('.studio-picker-close').getBoundingClientRect()
      const follow = el.querySelector('.writing-source-follow')?.getBoundingClientRect()
      if (box.left < 0 || box.right > innerWidth + 1 || box.top < 0 || box.bottom > innerHeight + 1) issues.push('viewport')
      if (follow && (follow.right > close.left || follow.height > 32)) issues.push('header')
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) issues.push('dialog overflow')
      for (const label of el.querySelectorAll('label.writing-source-follow, label.writing-skill-card')) {
        const input = label.querySelector('input')
        const r = label.getBoundingClientRect()
        const hit = input.getBoundingClientRect()
        if (getComputedStyle(input).opacity !== '0' || Math.abs(hit.width - r.width) > 1 || Math.abs(hit.height - r.height) > 1) issues.push('radio ' + input.ariaLabel)
        const icon = label.querySelector('svg').getBoundingClientRect()
        const text = label.querySelector('.writing-skill-identity')?.getBoundingClientRect()
        if (text && (icon.right > text.left || icon.bottom < text.top || icon.top > text.bottom)) issues.push('icon ' + input.ariaLabel)
        const check = label.querySelector('.writing-skill-check')?.getBoundingClientRect()
        const trash = label.nextElementSibling?.getBoundingClientRect()
        if (check && (text.right > check.left || check.right > r.right || check.bottom < text.top || check.top > text.bottom)) issues.push('check')
        if (trash && trash.left < hit.right - 1) issues.push('delete')
      }
      return issues
    })
    assert.deepEqual(report, [], file)
    assert.equal(await list.evaluate(l => l.scrollHeight > l.clientHeight + 1), long, file)
    assert.equal(await selected.count(), 1)
    assert.ok(await selected.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const view = el.parentElement.getBoundingClientRect()
      return rect.top >= view.top - 1 && rect.bottom <= view.bottom + 1
    }), file + ' selected row must be in view')
    console.log('PASS', file)
  }
  await all.waitFor()
  await all.click()
  await row(sample).waitFor()
  await checkRows('picker')
  const original = await current.innerText()
  const before = await names()
  assert.equal(original, '角色定妆')
  assert.deepEqual(before, [original, '按总表规则写词', sample])
  await row(original).getByText('已有提示词', { exact: true }).waitFor()
  await row(sample).getByText('暂无提示词', { exact: true }).waitFor()
  for (const saved of [row(original), lib.locator('.drama-studio-choices button[aria-pressed=true]')]) {
    const check = saved.locator('.writing-prompt-status[data-saved="true"] svg')
    await check.waitFor()
    assert.ok(await check.evaluate(icon => {
      const ctx = icon.ownerDocument.createElement('canvas').getContext('2d')
      ctx.fillStyle = getComputedStyle(icon).color
      ctx.fillRect(0, 0, 1, 1)
      const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data
      return green > red && green > blue
    }), 'Saved prompt check should use the green success color')
  }
  assert.equal(await row(sample).locator('.writing-prompt-status svg').count(), 0)
  assert.deepEqual(before, await quick.allTextContents())
  await child.keyboard.press('Escape')
  assert.ok(await all.evaluate(el => el === document.activeElement))
  const category = name => lib.locator('.dd-types button').filter({ hasText: name })
  await category('场景').click()
  await current.filter({ hasText: '按总表规则写词' }).waitFor()
  await all.click()
  await row(sample).waitFor()
  await checkRows('builtin')
  assert.deepEqual(await names(), ['按总表规则写词', sample])
  assert.deepEqual(await quick.allTextContents(), await names())
  await child.keyboard.press('Escape')
  await category('人物').click()
  await current.filter({ hasText: original }).waitFor()
  await lib.locator('.drama-management summary').click()
  await button(lib, '项目写词设置').click()
  const settings = lib.getByRole('region', { name: '项目写词设置', exact: true })
  const writer = settings.getByRole('radio', { name: sample })
  await writer.check()
  assert.ok(await writer.isChecked())
  await button(settings, '保存项目默认').click()
  await settings.waitFor({ state: 'hidden' })
  assert.equal(await parent.evaluate(async projectId => {
    const api = window.oxlycDesktop.dramaAssets
    const id = await api.getWritingDefault(projectId)
    return (await api.listWritingSkills(projectId)).entries.find(e => e.id === id)?.name
  }, projectId), sample)
  await all.click()
  await row(sample).filter({ hasText: '项目默认' }).waitFor()
  const ranked = await names()
  assert.deepEqual(ranked, [original, sample, before[1]])
  assert.deepEqual(ranked, await quick.allTextContents())
  await checkRows('ranked')
  await child.keyboard.press('ArrowDown')
  await current.filter({ hasText: sample }).waitFor()
  await selected.locator('input:enabled').waitFor()
  assert.deepEqual(await names(), ranked)
  assert.ok(await selected.locator('input').evaluate(el => el === document.activeElement), 'Selected skill keeps keyboard focus')
  await child.keyboard.press('ArrowUp')
  await current.filter({ hasText: original }).waitFor()
  await button(menu, '恢复项目默认').click()
  await current.filter({ hasText: sample }).waitFor()
  await all.click()
  assert.deepEqual(await names(), ranked)
  await checkRows('selected')
  await row(sample).locator('.writing-skill-delete').click()
  await button(menu, '取消').click()
  assert.equal(await selected.locator('strong').innerText(), sample)
  await row(sample).locator('.writing-skill-delete').click()
  await button(menu, '确认删除').click()
  await row(sample).waitFor({ state: 'detached' })
  await current.filter({ hasText: before[1] }).waitFor()
  await child.keyboard.press('Escape')
  await lib.locator('.drama-studio-choices button').filter({ hasText: original }).click()
  await current.filter({ hasText: original }).waitFor()
  console.log('PASS saved first, project default, cancel and remove the current default')

  const last = 'zzz-' + 'LongSkillName'.repeat(5)
  for (let i = 0; i < 16; i++) addWriter(userData, 'sample-' + i)
  addWriter(userData, last)
  await parent.evaluate(() => window.dispatchEvent(new Event('oxlyc-drama-writing-skills-changed')))
  await all.click()
  await row(last).locator('input').click()
  await current.filter({ hasText: last }).waitFor()
  await all.click()
  await checkRows('long', true)
  for (const [w, h, z] of [[860, 620, 1.25], [800, 690, 1.5]]) {
    await resize(w, h, z)
    await checkRows('compact-' + w, true)
    await menu.locator('summary').click()
    await checkRows('directory-' + w, true)
    await menu.locator('summary').click()
  }
  await child.keyboard.press('Escape')
  await resize(1280, 800, 1)
  await lib.locator('.drama-studio-choices button').filter({ hasText: original }).click()
  await current.filter({ hasText: original }).waitFor()
  await button(lib.locator('.drama-studio-grid'), '换装与高级生成').click()
  const advanced = lib.locator('.drama-batch-sheet')
  await advanced.locator('.studio-picker-row').filter({ hasText: '写词方式' }).click()
  await row(last).waitFor()
  assert.equal(await row('沿用当前提示词').count(), 1)
  await checkRows('advanced', true)
  await child.keyboard.press('Escape')
  await button(advanced, '关闭').first().click()
}
