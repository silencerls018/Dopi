import assert from 'node:assert/strict'

export async function verifyCandidateReview({ page, lib, exampleJson }) {
  const projectId = 'drama-ui-test'
  const openLibrary = () => page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await openLibrary()
  await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
  await lib.locator('.drama-file input').setInputFiles(exampleJson)
  await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
  await lib.getByText('已铺入全剧资产库。', { exact: false }).first().waitFor()
  const id = await page.evaluate(async project => {
    const api = window.oxlycDesktop.dramaAssets
    const { document: doc, revision } = await api.read(project)
    const asset = doc.library.assets.find(a => a.category === 'scene' && !a.archived)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    const images = []
    for (const color of ['red', 'green']) {
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 8, 8)
      images.push(await api.image(project, color + '.png', canvas.toDataURL()))
    }
    const saved = await api.write(project, revision, {
      ...doc, generation: { ...doc.generation, [asset.id]: { status: 'review', history: images, provisional: images[1] } },
    })
    if (!saved.ok) throw Error('Unable to seed candidate images')
    return asset.id
  }, projectId)
  const selection = lib.getByRole('region', { name: '批量制作' })
  const approve = selection.getByRole('button', { name: '集中定稿', exact: true })
  const openReview = async (wholeProject = false) => {
    await openLibrary()
    await lib.getByRole('button', { name: '批量制作', exact: true }).click()
    assert.ok(await approve.isDisabled())
    if (wholeProject) await selection.getByRole('button', { name: '全选筛选结果' }).click()
    else await lib.locator(`[id="drama-card-${id}"]`).getByRole('checkbox').check()
    await approve.click()
  }
  const review = lib.getByRole('region', { name: '集中挑选定稿图' })
  await page.reload()
  await openReview()
  await review.getByRole('button', { name: '取消暂用', exact: true }).click()
  await review.locator('[data-image-role="provisional"]').waitFor({ state: 'detached' })
  assert.equal(await review.getByRole('button', { name: /暂用|恢复用定稿|使用定稿中/ }).count(), 0)
  assert.equal(await review.getByRole('button', { name: /选为定稿$/ }).count(), 2)
  await review.getByRole('button', { name: /选为定稿$/ }).first().click()
  await review.getByText('已暂存 1 项，待保存定稿').waitFor()
  const read = () => page.evaluate(async project => (await window.oxlycDesktop.dramaAssets.read(project)).document, projectId)
  const before = await read()
  const picked = before.candidateReviewChoices[id].key
  assert.equal(before.generation[id].provisional, undefined)
  assert.equal(before.generation[id].history.length, 2)
  assert.equal(before.generation[id].selected, undefined)
  await review.getByRole('button', { name: '关闭' }).click()
  await page.reload()
  await openReview()
  assert.equal(await review.getByRole('button', { name: /已选待保存$/ }).getAttribute('aria-pressed'), 'true')
  await review.getByRole('button', { name: '保存选图', exact: true }).click()
  await review.waitFor({ state: 'detached' })
  const after = await read()
  assert.equal(after.generation[id].selected.mediaKey, picked)
  assert.equal(after.candidateReviewChoices[id], undefined)
  await page.evaluate(async ({ project, id, picked }) => {
    const api = window.oxlycDesktop.dramaAssets
    const { document: doc, revision } = await api.read(project)
    doc.library.assets.find(asset => asset.id === id).archived = true
    doc.candidateReviewChoices = { [id]: { key: picked } }
    if (!(await api.write(project, revision, doc)).ok) throw Error('Unable to seed archived review draft')
  }, { project: projectId, id, picked })
  await page.reload()
  await openReview(true)
  await review.getByRole('button', { name: '清除失效选图' }).click()
  await review.getByText('0 项可挑选', { exact: true }).waitFor()
  assert.equal((await read()).candidateReviewChoices[id], undefined)
  await review.getByRole('button', { name: '关闭' }).click()
  assert.ok(await approve.isDisabled(), 'No approval action should be available after clearing the last invalid choice')
}
