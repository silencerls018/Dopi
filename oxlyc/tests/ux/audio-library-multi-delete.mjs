import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

async function verifySelection(page, items, bodySelector) {
  await page.mouse.move(1, 1)
  const selected = items.and(page.locator('[data-selected=true]'))
  assert.equal(await selected.count(), 2)
  const bodies = selected.locator(bodySelector)
  assert.equal(await bodies.count(), 2)
  assert.ok(await bodies.evaluateAll(elements => elements.every(element => {
    const strip = getComputedStyle(element, '::before')
    const check = getComputedStyle(element, '::after')
    return strip.content !== 'none' && strip.outlineStyle === 'solid' && parseFloat(strip.outlineWidth) > 0 &&
      strip.backgroundColor !== 'rgba(0, 0, 0, 0)' && check.content.includes('✓') &&
      strip.pointerEvents === 'none' && check.pointerEvents === 'none'
  })), 'Both selected waveforms stay outlined and checked after the pointer leaves')
}

// Run with node tests/ux/audio-library-desktop.e2e.mjs --multi-delete
export async function verifyAudioMultiDelete({ app, page, temp, wav }) {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const projectId = 'multi-delete-audio'
  const names = Array.from({ length: 8 }, (_, i) => 'take-' + i)
  const projectRoot = await page.evaluate(async ({ projectId, names }) => {
    const nodes = names.map((id, i) => ({
      id, kind: 'audio', categoryId: 'shots', title: id, status: 'success', meta: { audioTag: 'voice' },
      position: { x: 100 + (i % 2) * 560, y: 150 + Math.floor(i / 2) * 140 },
      result: { id: 'output-' + id, type: 'audio', createdAt: 200 + i, model: 'fixture',
        url: 'oxlyc-local://asset/' + projectId + '/assets/' + id + '.wav' },
    }))
    const project = await window.oxlycDesktop.projects.create({ id: projectId, name: '声音多选验收', version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    return project.lastKnownRootPath
  }, { projectId, names })
  const external = path.join(temp, 'original.wav')
  fs.writeFileSync(external, wav)
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
  const copies = names.map(name => path.join(projectRoot, 'assets', name + '.wav'))
  for (const copy of copies) fs.copyFileSync(external, copy)
  await app.evaluate(({ shell }) => {
    const trash = shell.trashItem.bind(shell)
    globalThis.audioTrash = []
    globalThis.audioDeleteBatches = []
    shell.trashItem = async file => {
      const start = Date.now()
      await trash(file)
      globalThis.audioTrash.push({ file, start, end: Date.now() })
    }
  })
  const recycled = () => app.evaluate(() => globalThis.audioTrash.filter(item => item.file.endsWith('.wav')))
  const nav = page.locator('.canvas-category-strip')
  const openBoard = () => nav.getByRole('button', { name: '声音', exact: true }).click()
  const board = page.locator('[data-canvas-orb-board=audio]')
  const cards = board.locator('[data-orb-node][data-kind=audio]')
  const nodes = page.locator('.generation-canvas-v2-node[data-kind=audio]')
  const node = name => nodes.and(page.locator('[data-node-id="' + name + '"]'))
  const clickNode = (name, ...modifiers) => node(name).click({ modifiers, position: { x: 12, y: 6 } })
  const waitForNodeCount = count => page.waitForFunction(async ({ count, projectId }) => {
    const record = await window.oxlycDesktop.projects.read(projectId)
    return record.payload.generationCanvas.nodes.length === count
  }, { count, projectId })
  await page.evaluate(id => { location.hash = '/studio?projectId=' + id }, projectId)
  await page.reload()
  await node(names[0]).waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  await clickNode(names[0])
  await clickNode(names[2], 'Shift')
  await page.locator('.generation-canvas-v2__selection-bounds').waitFor()
  await verifySelection(page, nodes, '[data-focus-body=card]')
  await page.screenshot({ path: path.join(temp, 'canvas-multi-selected.png') })
  const removePair = async () => {
    const start = performance.now()
    await page.keyboard.press('Delete')
    await node(names[0]).waitFor({ state: 'detached' })
    await node(names[2]).waitFor({ state: 'detached' })
    assert.ok(await node(names[1]).isVisible())
    return Math.round(performance.now() - start)
  }
  const canvasDeleteMs = await removePair()
  await page.keyboard.press('ControlOrMeta+z')
  await node(names[0]).waitFor()
  await node(names[2]).waitFor()
  await clickNode(names[0])
  await clickNode(names[2], 'ControlOrMeta')
  await removePair()
  await waitForNodeCount(names.length - 2)
  assert.deepEqual(await recycled(), [])
  for (const copy of copies) assert.deepEqual(fs.readFileSync(copy), wav)
  await openBoard()
  await cards.nth(names.length - 1).waitFor()
  await cards.first().click({ position: { x: 8, y: 8 }, modifiers: ['ControlOrMeta'] })
  await cards.nth(1).click({ position: { x: 8, y: 8 }, modifiers: ['ControlOrMeta'] })
  const selection = cards.and(page.locator('[data-selected=true]'))
  await verifySelection(page, cards, '.orb-board-node-media')
  await board.locator('[data-board-selection-count="2"]').filter({ hasText: /已选\s*2/ }).waitFor()
  await page.screenshot({ path: path.join(temp, 'library-multi-selected.png') })
  const cancel = page.getByRole('button', { name: '取消', exact: true })
  const confirm = page.getByRole('button', { name: '删除', exact: true })
  const title = count => page.getByText('删除 ' + count + ' 个项目素材？', { exact: true })
  assert.ok(await board.locator('.orb-board-viewport').evaluate(el => el === document.activeElement),
    'Starting a multi-selection with a modifier gives the sound board keyboard focus')
  // Keyboard focus on one member must not silently shrink the pending batch.
  await selection.first().focus()
  await page.keyboard.press('Delete')
  await title(2).waitFor()
  await cancel.click()
  await selection.nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除 2 个项目素材', exact: true }).click()
  await title(2).waitFor()
  await cancel.click()
  assert.equal(await selection.count(), 2)
  assert.deepEqual(await recycled(), [])
  for (const copy of copies) assert.ok(fs.existsSync(copy))
  await board.locator('.orb-board-viewport').focus()
  await page.keyboard.press('ControlOrMeta+a')
  assert.equal(await selection.count(), names.length)
  await page.keyboard.press('Delete')
  await title(names.length).waitFor()
  await page.getByText(/文件将移到系统回收站.*项目外的原文件不受影响/).waitFor()
  // Capture even a short-lived pending state on fast machines, independently of Playwright polling.
  await confirm.evaluate(button => {
    button.addEventListener('click', () => {
      const start = performance.now()
      const metrics = window.audioDeletion = { start: Date.now() }
      const observer = new MutationObserver(() => {
        const elapsed = Math.round(performance.now() - start)
        const status = document.querySelector('[data-canvas-orb-board=audio] [data-board-deleting][role=status]')
        if (status?.getClientRects().length) {
          metrics.feedbackMs ??= elapsed
          metrics.status = status.textContent
        }
        if (!document.querySelector('[data-canvas-orb-board=audio] [data-orb-node]')) metrics.disappearMs ??= elapsed
        if (metrics.disappearMs !== undefined && metrics.feedbackMs !== undefined) observer.disconnect()
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }, { capture: true, once: true })
  })
  await confirm.click()
  await cards.first().waitFor({ state: 'detached' })
  await board.locator('[data-board-deleting]').waitFor({ state: 'detached' })
  const { start, feedbackMs, disappearMs, status } = await page.evaluate(() => window.audioDeletion)
  assert.ok(status?.includes('正在将 ' + names.length + ' 个项目音频移到回收站'), 'The sound board shows the pending count')
  assert.ok(Number.isFinite(disappearMs))
  const batches = await app.evaluate(() => globalThis.audioDeleteBatches)
  assert.deepEqual(batches.map(paths => paths.length), [names.length], 'Submit all selected files to the desktop together')
  const trash = await recycled()
  assert.deepEqual(trash.map(item => path.resolve(item.file)).sort(), [...copies].sort())
  const firstTrash = Math.min(...trash.map(item => item.start))
  const lastTrash = Math.max(...trash.map(item => item.end))
  console.log({ canvasDeleteMs, feedbackMs, disappearMs, beforeTrashMs: firstTrash - start,
    recycleMs: lastTrash - firstTrash, completeMs: lastTrash - start, fileCount: names.length, temp })
  for (const copy of copies) assert.equal(fs.existsSync(copy), false)
  assert.deepEqual(fs.readFileSync(external), wav)
  await page.reload()
  await node(names[1]).waitFor()
  const record = await page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId)
  const saved = record.payload.generationCanvas.nodes
  assert.equal(saved.length, names.length - 2)
  assert.ok(saved.every(node => !node.result && !node.history?.length))
  await openBoard()
  await board.waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-canvas-orb-board=audio] .orb-board-title')?.textContent.includes('加载'))
  assert.equal(await cards.count(), 0)
  assert.deepEqual(errors, [])
}
