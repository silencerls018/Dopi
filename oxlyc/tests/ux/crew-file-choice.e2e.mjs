import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/crew-file-choice.fixture.tsx', 'crew-file-choice', async (page, {base, output}) => {
  await page.goto(base)
  await page.getByRole('button', {name:'已有，填写位置'}).click()
  assert.equal(await page.getByRole('button', {name:'继续', exact:true}).isDisabled(), true)
  assert.deepEqual(await page.evaluate(() => window.fileChoiceFixture.answers), [])
  await page.getByRole('textbox', {name:'文件或目录位置'}).fill('D:/参考资料/镜头模板.md')
  await page.evaluate(() => { window.fileChoiceFixture.failOnce = true })
  await page.getByRole('button', {name:'继续', exact:true}).click()
  await page.getByRole('alert').waitFor()
  assert.deepEqual(await page.evaluate(() => window.fileChoiceFixture.answers), [])
  await page.screenshot({ path:path.join(output, 'file-location-choice.png') })
  await page.getByRole('button', {name:'继续', exact:true}).click()
  await page.waitForFunction(() => window.fileChoiceFixture.answers.length === 1)
  assert.deepEqual(await page.evaluate(() => window.fileChoiceFixture.answers.map(a => [a.choice,a.location])), [['have', 'D:/参考资料/镜头模板.md']])
  for (const [name,choice] of [['没有','missing'],['跳过这个环节','skip']]) {
    await page.reload()
    await page.getByRole('button', {name,exact:true}).click()
    await page.waitForFunction(() => window.fileChoiceFixture.answers.length === 1)
    assert.equal(await page.evaluate(() => window.fileChoiceFixture.answers[0].choice), choice)
  }
  await page.reload()
  await page.getByRole('button', {name:'已有，填写位置'}).waitFor()
  await page.getByRole('button', {name:'切换到项目B'}).click()
  assert.equal(await page.locator('[data-crew-file-choice]').count(), 0)
  console.log('PASS: have requires location, failed answer retries, all choices submit once, switching project removes stale questions')
})
