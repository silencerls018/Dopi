import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/subproject-asset-mentions.fixture.tsx', 'subproject-asset-mentions', async (page, { base }) => {
  const editor = page.locator('.ProseMirror')
  const list = page.locator('[data-mention-list]')
  const output = page.locator('output')
  const items = list.locator('[data-mention-item]')
  await page.goto(base + '/?crossSceneFinal&missing&noSibling&name=Elena+Ross')
  await editor.click()
  await page.keyboard.insertText('@Elena Ross')
  await page.keyboard.press('Escape')
  const link = page.locator('[data-smart-reference-trigger]')
  await link.click()
  const issue = page.locator('[data-reference-issue]')
  await editor.locator('[data-asset-mention]').or(issue).first().waitFor({ timeout: 6000 })
  assert.deepEqual(await issue.allTextContents(), [])
  const expected = [base + '/image/approved-portrait.png']
  assert.deepEqual(JSON.parse(await output.getAttribute('data-reference-urls')), expected)
  const linked = await page.evaluate(() => window.submissionFixture.sources())
  assert.equal(linked.length, 1)
  await link.click()
  assert.deepEqual(await page.evaluate(() => window.submissionFixture.sources()), linked)
  const submission = await page.evaluate(() => window.submissionFixture.request())
  assert.deepEqual(submission.extras.referenceImages, expected)
  assert.match(submission.prompt, /@图1/)
  console.log('PASS: a fresh @Elena Ross video on 1-1 links the only approved portrait from 1-2 once and sends the same reference.')

  await page.goto(base + '/?timedOutProp&pending&noSibling&name=蓝色火种')
  await link.click()
  const full = page.locator('[data-reference-issue="full"]')
  await full.waitFor({ timeout: 6000 })
  assert.match(await full.innerText(), /已找到定稿图/)
  assert.match(await full.innerText(), /1 张参考图，已连接「站位」/)
  const replaceFrame = page.getByRole('button', { name: '用定稿图替换尾帧' })
  assert.equal(await replaceFrame.count(), 0)
  assert.match(await output.innerText(), /@蓝色火种 蓝色火种；/)
  assert.deepEqual(await page.evaluate(() => window.submissionFixture.sources()), ['existing'])
  await page.getByRole('button', { name: '更换视频模型' }).click()
  await link.click()
  await editor.locator('[data-asset-mention]').waitFor({ timeout: 6000 })
  assert.equal(await issue.count(), 0)
  const approved = 'oxlyc-local://asset/fixture/.oxlyc/drama-media/approved.png'
  assert.ok((await output.innerText()).includes(encodeURIComponent(approved) + '] 蓝色火种；'))
  await link.click()
  assert.deepEqual(await page.evaluate(() => window.submissionFixture.sources()), ['existing', 'approved'])
  const multi = await page.evaluate(() => window.submissionFixture.request())
  assert.deepEqual(multi.extras.referenceImages.toSorted(), [base + '/image/existing.png', approved].toSorted())
  console.log('PASS: Smart Link identifies the occupied image slot, preserves its edge and links the approved prop once after switching modes.')

  await page.goto(base + '/?timedOutProp&pending&noSibling&oldFrame&name=蓝色火种')
  await link.click()
  await replaceFrame.waitFor({ timeout: 6000 })
  const initial = await page.evaluate(() => window.submissionFixture.state())
  assert.deepEqual(await page.evaluate(() => window.submissionFixture.sources()), ['existing'])
  await replaceFrame.click()
  await editor.locator('[data-asset-mention]').waitFor({ timeout: 6000 })
  assert.deepEqual(await page.evaluate(() => window.submissionFixture.sources()), ['approved'])
  const changed = await page.evaluate(() => window.submissionFixture.state())
  assert.deepEqual(changed.nodes, initial.nodes)
  assert.deepEqual(changed.meta.magicReferenceBindings.map(row => row.url), [approved])
  assert.deepEqual(changed.meta.videoAssetBindings.map(row => row.imageUrl), [approved])
  await page.evaluate(() => window.submissionFixture.undo())
  assert.deepEqual(await page.evaluate(() => window.submissionFixture.sources()), ['existing'])
  assert.deepEqual((await page.evaluate(() => window.submissionFixture.state())).meta.videoAssetBindings, initial.meta.videoAssetBindings)
  console.log('PASS: the old extracted frame can be replaced explicitly, keeps its source and restores both the wire and bindings on undo.')

  for (const imported of [false, true]) {
    await page.goto(base + '/?approvedRole&noSibling&name=伊森·科尔' + (imported ? '&imported' : ''))
    const sources = () => page.evaluate(() => window.submissionFixture.sources())
    await link.click()
    if (imported) {
      const dialog = page.locator('[data-magic-reference-popover]')
      await dialog.getByText(/当前连的是同名项目文件/).waitFor({ timeout: 6000 })
      assert.deepEqual(await sources(), ['local-file'])
      assert.equal(await dialog.locator('section button').count(), 1)
      await dialog.getByRole('button', { name: /定稿图/ }).click()
    }
    await page.waitForFunction(() => window.submissionFixture.sources().includes('approved-role'), null, { timeout: 6000 })
    assert.deepEqual(await sources(), ['approved-role'])
    await link.click()
    assert.equal(await page.locator('[data-magic-reference-popover]').count(), 0)
    assert.deepEqual(await sources(), ['approved-role'])
    const state = await page.evaluate(() => window.submissionFixture.state())
    assert.deepEqual(state.nodes, ['target', 'local-file', 'approved-role'])
    assert.deepEqual(state.meta.videoAssetBindings.map(row => row.imageUrl), [base + '/image/approved.png'])
    assert.deepEqual((await page.evaluate(() => window.submissionFixture.request())).extras.referenceImages, [base + '/image/approved.png'])
    if (imported) {
      await page.evaluate(() => window.submissionFixture.undo())
      assert.deepEqual(await sources(), ['local-file'])
    }
  }
  console.log('PASS: a plain role resolves to the final. Replacing a previous import requires a click, preserves the original and supports undo.')

  await page.goto(base + '/?managedNames&noSibling&authored&name=Mateo+Miller')
  await link.click()
  const portraits = page.locator('[data-magic-reference-popover] section button')
  await portraits.nth(1).waitFor()
  assert.deepEqual(await portraits.allTextContents(), ['Mateo Miller道具', 'Mateo Miller全剧资产库'])
  assert.equal(await portraits.locator('[title*="fe1eb5da"]').count(), 0)
  const scroll = page.locator('[data-magic-reference-popover] [data-asset-browser-scroll]')
  assert.ok(await scroll.evaluate(element => element.scrollWidth <= element.clientWidth))
  await portraits.filter({ hasText: '全剧资产库' }).click()
  assert.deepEqual(JSON.parse(await output.getAttribute('data-reference-urls')), [base + '/image/' + 'fe1eb5da'.repeat(8) + '.png'])
  console.log('PASS: source labels hide storage names from both metadata and URLs, while the selected image still links.')

  for (const saved of ['&bound', '&bound&retyped', '']) {
    const bound = Boolean(saved)
    await page.goto(base + '/?published&noSibling&name=恩芭' + saved)
    await page.getByText('上传的图片', { exact: true }).click()
    const title = page.getByRole('textbox', { name: '点击编辑名字' })
    await title.fill('恩芭')
    await title.press('Enter')
    const trigger = page.locator('[data-smart-reference-trigger]')
    const dialog = page.locator('[data-magic-reference-popover]')
    const candidates = dialog.locator('section button')
    const before = await output.innerText()
    const sources = () => page.evaluate(() => window.submissionFixture.sources())
    await trigger.click()
    await candidates.nth(1).waitFor()
    assert.equal(await candidates.count(), 2)
    assert.ok((await candidates.allTextContents()).some(text => text.includes('恩芭1-1')))
    assert.match(await candidates.filter({ hasText: 'local-file.png' }).innerText(), /分镜/)
    assert.match(await candidates.filter({ hasText: 'library-file.png' }).innerText(), new RegExp(bound ? '角色' : '全剧资产库'))
    assert.equal(await candidates.filter({ hasText: 'library-file.png' }).getAttribute('aria-pressed'), String(bound))
    assert.equal(await output.innerText(), before)
    assert.deepEqual(await sources(), bound ? ['library-file'] : [])
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 0)
    assert.deepEqual(await sources(), bound ? ['library-file'] : [])
    await trigger.click()
    await candidates.filter({ hasText: 'local-file.png' }).click()
    assert.deepEqual(await sources(), ['local-file'])
    const request = await page.evaluate(() => window.submissionFixture.request())
    assert.deepEqual(request.extras.referenceImages, [base + '/image/local-file.png'])
    assert.ok(request.prompt.includes('@图1 恩芭，黑色长裙'))
    assert.ok(!(await output.innerText()).includes('library-file.png'))
    await trigger.click()
    assert.equal(await candidates.filter({ hasText: 'local-file.png' }).getAttribute('aria-pressed'), 'true')
    await candidates.filter({ hasText: 'library-file.png' }).click()
    const restored = await page.evaluate(() => window.submissionFixture.request())
    assert.deepEqual(restored.extras.referenceImages, [base + '/image/library-file.png'])
  }
  console.log('PASS: renaming a canvas image to a published character alias offers both files and submits the chosen one, including for an already wired shot.')
  for (const [query, expected] of [
    ['category=shots', 'local-file'], ['category=cast', 'local-file'],
    ['category=prop', 'local-file'], ['category=scene', 'local-file'], ['missing', 'remote-file'],
  ]) {
    await page.goto(base + '/?' + query)
    await editor.click()
    await page.keyboard.type('@')
    await page.keyboard.insertText('参考稿')
    await items.first().waitFor()
    assert.equal(await items.count(), 1, query)
    await page.keyboard.press('Enter')
    await editor.locator('[data-asset-mention]').waitFor()
    const url = base + '/image/' + expected + '.png'
    assert.deepEqual(JSON.parse(await output.getAttribute('data-reference-urls')), [url], query)
    assert.ok((await output.innerText()).includes(encodeURIComponent(url)), query)
    console.log('PASS: selected ' + expected + ' for ' + query)
  }

  for (const query of ['category=prop', 'missing', 'ambiguous', 'pending']) {
    await page.goto(base + '/?authored&' + query)
    await page.locator('[data-smart-reference-trigger]').click()
    if (query === 'pending') {
      await page.locator('[data-magic-reference-popover]').getByText(/本子项目有同名资产/).waitFor()
      assert.deepEqual(JSON.parse(await output.getAttribute('data-reference-urls')), [])
      assert.ok((await output.innerText()).includes('@参考稿'))
    } else {
      if (query === 'ambiguous') {
        const dialog = page.locator('[data-magic-reference-popover]')
        await dialog.getByRole('button', { name: /second-local-file\.png/ }).waitFor()
        assert.equal(await dialog.getByRole('button', { name: /remote-file\.png/ }).count(), 0)
        await dialog.getByRole('button', { name: /second-local-file\.png/ }).click()
      }
      await editor.locator('[data-asset-mention]').waitFor()
      const selected = query === 'missing' ? 'remote-file' : query === 'ambiguous' ? 'second-local-file' : 'local-file'
      assert.deepEqual(JSON.parse(await output.getAttribute('data-reference-urls')), [base + '/image/' + selected + '.png'])
    }
  }
  console.log('PASS: @ selection checks all four local categories before other canvases; smart linking preserves a pending local name.')
  for (const query of ['pending', 'missing', 'missing&noSibling']) {
    await page.goto(base + '/?saved&name=手机&' + query)
    await editor.getByText('@手机', { exact: true }).waitFor()
    const saved = await output.innerText()
    const request = await page.evaluate(() => window.submissionFixture.request())
    const fallback = query === 'missing'
    assert.equal(request.prompt, '[素材引用]\n人物：@图1\n道具：' + (fallback ? '@图2' : '手机') + '\n[正文]\n她拿起手机。')
    assert.deepEqual(request.extras.referenceImages, (fallback ? ['actor', 'remote-file'] : ['actor']).map(id => base + '/image/' + id + '.png'))
    if (query === 'pending') {
      await page.evaluate(() => window.submissionFixture.finishLocalImage())
      const retry = await page.evaluate(() => window.submissionFixture.request())
      assert.ok(retry.prompt.includes('道具：@图2'))
      assert.deepEqual(retry.extras.referenceImages, ['actor', 'local-file'].map(id => base + '/image/' + id + '.png'))
    }
    assert.equal(await output.innerText(), saved)
  }
  console.log('PASS: a saved card submits by name with no image, resolves an available sibling, and uses the newly available local file on retry.')

  const waitForReference = url => page.waitForFunction(expected =>
    document.querySelector('output')?.getAttribute('data-reference-urls') === JSON.stringify([expected]), url)
  for (const swap of ['delete-then-rename', 'rename-then-delete', 'choose']) {
    await page.goto(base + '/?authored&replacement&name=哦')
    const oldUrl = base + '/image/local-file.png'
    const newUrl = base + '/image/replacement.png'
    await waitForReference(oldUrl)
    if (swap === 'delete-then-rename') await page.getByRole('button', { name: '删除旧图' }).click()
    await page.getByText('新图', { exact: true }).click()
    const title = page.getByRole('textbox', { name: '点击编辑名字' })
    await title.fill('哦')
    await title.press('Enter')
    if (swap !== 'delete-then-rename') {
      await page.getByText(/已保存。画布上有多个「哦」/).waitFor()
      assert.deepEqual(JSON.parse(await output.getAttribute('data-reference-urls')), [oldUrl])
      if (swap === 'choose') {
        await page.locator('[data-smart-reference-trigger]').click()
        await page.getByRole('dialog').getByRole('button', { name: /replacement\.png/ }).click()
      } else await page.getByRole('button', { name: '删除旧图' }).click()
    }
    await waitForReference(newUrl)
    const request = await page.evaluate(() => window.submissionFixture.request())
    assert.deepEqual(request.extras.referenceImages, [newUrl])
    assert.ok((await output.innerText()).includes(encodeURIComponent(newUrl)))
  }
  console.log('PASS: renaming before or after deleting the original relinks the video prompt and submits only the replacement image.')
})
