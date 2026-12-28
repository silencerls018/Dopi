import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const name = 'crimson-stage-editorial-portraits'
const skills = [
  { id: 'builtin', name: '文字整理', source: 'builtin', description: '保留原意，整理段落。', hasScripts: false },
  { id: 'user:a', name, source: 'user', description: '柔光 人像', hasScripts: true },
  { id: 'user:b', name, source: 'user', description: '柔光 宫廷', hasScripts: true },
  { id: 'user:c', name: 'DOPI 视频节点提示词模板 v2.3', source: 'user', description: '剧本节奏', hasScripts: false },
  { id: 'user:d', name: 'verylongtitle'.repeat(8), source: 'user', description: '', hasScripts: false },
]

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-skill-picker', async (page, { base, output }) => {
  await page.addInitScript(rows => sessionStorage.setItem('native-fixture-skills', JSON.stringify(rows)), skills)
  const menu = page.getByRole('dialog', { name: '选择 Skill' })
  const toggle = page.getByRole('button', { name: 'Skill', exact: true })
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const search = menu.getByRole('searchbox', { name: '搜索 Skill' })
  const draft = '待发送的剧本草稿'
  for (const theme of ['dark', 'light']) {
    await page.goto(base + '?theme=' + theme)
    await page.evaluate(() => nativeCanvasFixture.resize(300))
    await input.fill(draft)
    await toggle.click()
    await search.waitFor()
    assert.ok(await search.evaluate(el => el === document.activeElement))
    assert.equal(await menu.getByRole('radio').count(), skills.length)
    assert.equal(await menu.getByRole('button', { name: /^删除 Skill/ }).count(), 0)
    assert.equal(await menu.getByRole('button', { name: /^Skill 详情/ }).count(), skills.length)
    await menu.getByRole('button', { name: 'Skill 详情 文字整理' }).click()
    assert.equal(await menu.getByRole('button', { name: /^删除 Skill/ }).count(), 0)
    await menu.getByRole('button', { name: 'Skill 详情 文字整理' }).click()
    assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth))
    assert.ok(await menu.locator('.canvas-assistant__skill-title').evaluateAll(titles =>
      titles.length === 5 && titles.every(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)))
    await menu.screenshot({ path: path.join(output, theme + '.png') })

    const beforeSearch = await search.boundingBox()
    await search.fill('CRIMSON 宫廷')
    assert.ok(Math.abs(beforeSearch.y - (await search.boundingBox()).y) <= 1)
    const second = menu.getByRole('radio', { name: name + ' · #2', exact: true })
    assert.equal(await menu.getByRole('radio').count(), 1)
    assert.equal(await second.inputValue(), 'user:b')
    await search.press('Enter')
    await menu.waitFor({ state: 'detached' })
    assert.ok(await input.evaluate(el => el === document.activeElement))
    assert.equal(await input.inputValue(), draft)
    assert.ok((await page.getByLabel('已选择的 Skill').innerText()).includes('#2'))

    await toggle.click()
    assert.equal(await menu.getByRole('radio', { checked: true }).inputValue(), 'user:b')
    await search.fill('没有这样的技能')
    await search.press('Enter')
    await menu.getByRole('button', { name: '清空搜索' }).click()
    assert.equal(await menu.getByRole('radio').count(), skills.length)
    await search.fill('crimson')
    await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.ok(await menu.isVisible())
    await search.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    assert.ok(await second.evaluate(el => el === document.activeElement))
    await page.keyboard.press('Escape')
    assert.ok(await toggle.evaluate(el => el === document.activeElement))
    await toggle.click()
    const rename = menu.getByRole('button', { name: '重命名 Skill ' + name + ' · #2', exact: true })
    const editor = page.getByRole('dialog', { name: '重命名 Skill' })
    const alias = editor.getByLabel('自定义名称')
    await menu.getByRole('button', { name: 'Skill 详情 ' + name + ' · #2' }).click()
    assert.equal(await menu.getByRole('button', { name: /^删除 Skill/ }).count(), 1)
    await rename.click()
    await alias.fill('不保存')
    await alias.press('Escape')
    assert.ok(await second.isChecked())
    await rename.click()
    await alias.fill('   ')
    assert.ok(await editor.getByRole('button', { name: '保存', exact: true }).isDisabled())
    await alias.fill('宫廷人像')
    await alias.press('Enter')
    const renamed = menu.getByRole('radio', { name: '宫廷人像', exact: true })
    await renamed.waitFor()
    assert.equal(await renamed.inputValue(), 'user:b')
    assert.ok(await renamed.isChecked())
    assert.equal(await menu.getByRole('radio', { name, exact: true }).inputValue(), 'user:a')
    assert.ok((await page.getByLabel('已选择的 Skill').innerText()).includes('宫廷人像'))
    await search.fill(name)
    assert.equal(await menu.getByRole('radio').count(), 2)
    assert.ok(await menu.getByText('原名 ' + name, { exact: false }).isVisible())
    await search.fill('宫廷人像')
    assert.equal(await menu.getByRole('radio').count(), 1)
    await menu.getByRole('button', { name: 'Skill 详情 宫廷人像' }).click()
    await menu.getByRole('button', { name: '重命名 Skill 宫廷人像' }).click()
    await editor.getByRole('button', { name: '恢复原名' }).click()
    assert.ok(await second.isChecked())
    await second.click()
    assert.equal(await page.locator('.canvas-assistant__skill-chips').count(), 0)
    assert.equal(await input.inputValue(), draft)
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.deletedSkills), [])
  }
})
