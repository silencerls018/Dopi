import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

// Exercise real node components with an offline catalog and isolated in-memory canvas.
await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'category-node-composer', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1560, height: 980 })
  await page.goto(base)
  await page.locator('[data-inline-composer]').first().waitFor()
  const node = page.locator('[data-node-id="node-1"]')
  for (const [kind, categoryId, renderKind] of [
    ['image', 'shots', 'shot-frame'],
    ['image', 'cast', 'character-card'],
    ['character', 'cast', 'character-card'],
    ['scene', 'scene', 'scene-card'],
    ['image', 'prop', 'prop-card'],
    ['keyframe', 'cast', 'character-card'],
    ['video', 'cast', 'character-card'],
  ]) {
    await page.evaluate(({ kind, categoryId, renderKind }) => {
      window.inlineTest.load()
      const store = window.inlineTest.canvas.getState()
      const source = store.nodes.find(node => node.id === 'node-0')
      const target = store.nodes.find(node => node.id === 'node-1')
      store.restoreSnapshot({
        nodes: [
          { ...source, kind: 'asset', position: { x: 1100, y: 160 }, result: { type: 'image', url: '/image/reference.png', createdAt: 1 } },
          { ...target, kind, categoryId, renderKind, title: '分类节点', position: { x: 220, y: 160 },
            prompt: '电影画面，飞船掠过乌云。\n'.repeat(50), derivedFrom: source.id,
            meta: { ...target.meta, modelKey: kind === 'video' ? 'fixture-video-0' : 'fixture-image-0', characterId: 'existing-character' },
          },
        ],
        edges: [{ id: 'reference-edge', source: source.id, target: target.id }], groups: [], selectedNodeIds: [],
      })
    }, { kind, categoryId, renderKind })
    await node.locator('.node-inline-composer__prompt-preview').waitFor()
    assert.equal(await page.locator('.ProseMirror').count(), 0)
    assert.equal(await node.locator('.node-inline-composer__thumbnail').count(), 1)
    await node.locator('.node-inline-composer__prompt-preview').click()
    const editor = node.locator('.ProseMirror')
    await editor.waitFor()
    assert.equal(await page.locator('.ProseMirror').count(), 1)
    assert.equal(await node.locator('.generation-canvas-v2-node__composer-card:not(.node-inline-composer__card)').count(), 0)
    const geometry = await node.locator('.node-inline-composer__prompt').evaluate(element => ({ height: element.clientHeight, scroll: element.scrollHeight }))
    assert.equal(geometry.height, 168)
    assert.ok(geometry.scroll > geometry.height)
    assert.ok(await node.locator('[data-inline-generate]').isVisible())
    const prompt = `编辑后的 ${kind}/${categoryId} 提示词`
    // Select through the rich editor's keymap. A DOM-only fill can lose its
    // selection when ProseMirror synchronizes focus on this newly mounted node.
    await editor.press('ControlOrMeta+a')
    await page.keyboard.insertText(prompt)
    assert.equal(await editor.innerText(), prompt)
    await node.locator('[data-inline-expand]').click()
    const expanded = page.locator('[data-expanded-node-prompt]')
    await expanded.waitFor()
    assert.match(await expanded.innerText(), new RegExp(prompt))
    await page.keyboard.press('Escape')
    await node.getByRole('button', { name: '模型', exact: true }).click()
    await page.getByRole('textbox', { name: '搜索', exact: true }).fill('测试模型 B')
    await page.getByRole('option').click()
    await node.locator('[data-inline-summary]').click()
    await page.locator('.node-inline-parameter-grid').getByRole('button', { name: '21:9', exact: true }).click()
    await page.getByRole('group', { name: '生成数量', exact: true }).getByRole('button', { name: '4个', exact: true }).click()
    await page.keyboard.press('Escape')
    const state = await page.evaluate(() => {
      const { nodes, edges } = window.inlineTest.canvas.getState()
      const node = nodes.find(node => node.id === 'node-1')
      return { prompt: node.prompt, model: node.meta.modelKey, ratio: node.meta.aspect_ratio, count: node.meta.generationVariantCount,
        categoryId: node.categoryId, characterId: node.meta.characterId, derivedFrom: node.derivedFrom, edges }
    })
    assert.deepEqual(state, { prompt, model: `fixture-${kind === 'video' ? 'video' : 'image'}-1`, ratio: '21:9', count: 4,
      categoryId, characterId: 'existing-character', derivedFrom: 'node-0', edges: [{ id: 'reference-edge', source: 'node-0', target: 'node-1' }] })
    await node.locator('[data-node-composer-pin]').click()
    assert.equal(await node.locator('[data-inline-composer]').getAttribute('data-composer-pinned'), 'false')
    await page.getByRole('button', { name: '取消选择', exact: true }).click()
    assert.equal(await node.locator('[data-inline-composer]').count(), 0)
    await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-1'))
    await node.locator('.ProseMirror').waitFor()
    assert.equal(await node.locator('.ProseMirror').innerText(), prompt)
    await node.locator('[data-node-composer-pin]').click()
    assert.equal(await node.locator('[data-inline-composer]').getAttribute('data-composer-pinned'), 'true')
    await page.evaluate(() => window.inlineTest.zoom(0.65))
    await page.screenshot({ path: path.join(output, `${kind}-${categoryId}.png`) })
    await page.evaluate(() => window.inlineTest.zoom(1))
  }
  // A saved image mode must look identical before and after activating the editor.
  for (const kind of ['image', 'character', 'scene', 'keyframe']) {
    await page.evaluate(kind => {
      const store = window.inlineTest.canvas.getState()
      store.selectNode('')
      store.updateNode('node-1', { kind, categoryId: 'cast', renderKind: 'character-card',
        meta: { modelKey: 'fixture-image-pro', modelVendor: 'fixture', archetype: { id: 'libtv-general-image-pro', modeId: 'i2i' }, referenceImageUrls: ['/image/reference.png'] } })
    }, kind)
    const mode = node.locator('.node-inline-composer__mode')
    await mode.waitFor()
    const label = await mode.innerText()
    assert.ok(label)
    assert.equal(await mode.evaluate(element => element.tagName), 'SPAN')
    await node.locator('.node-inline-composer__prompt-preview').click()
    await node.locator('.ProseMirror').waitFor()
    assert.equal(await mode.innerText(), label)
  }
  console.log('Category composer: 7 main/classified generator paths, prompt edits, references, model/parameters, pinning, zoom and 4 idle/active image modes passed. No live generation.')
})
