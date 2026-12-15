import assert from 'node:assert/strict'

async function inspectButton(button) {
  return button.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el)
    const text = range.getBoundingClientRect()
    const { innerWidth, innerHeight } = el.ownerDocument.defaultView
    const middle = el.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return {
      top: rect.top, bottom: rect.bottom, height: rect.height,
      labelFits: text.top >= rect.top && text.bottom <= rect.bottom && text.left >= rect.left && text.right <= rect.right,
      onScreen: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth,
      clickable: el.contains(middle),
    }
  })
}

export async function verifyAnalysisImportLayout(app, child, panel) {
  const host = await app.browserWindow(child)
  const previous = await host.evaluate(win => ({ bounds: win.getBounds(), zoom: win.webContents.getZoomFactor(), maximized: win.isMaximized() }))
  const content = panel.getByRole('region', { name: '分析与入库核对', exact: true })
  const commit = panel.getByRole('button', { name: '铺入资产库', exact: true })
  const todos = content.locator('details').filter({ has: child.locator('summary', { hasText: /^待确认事项（2）$/u }) })
  const identity = content.locator('details').filter({ has: child.locator('summary', { hasText: /^对照原文，确认跨场资产身份/u }) })
  try {
    for (const [width, height, zoom] of [[1280, 760, 1], [1024, 640, 1.25], [800, 560, 1.5]]) {
      const size = await host.evaluate((win, { width, height, zoom }) => {
        if (win.isMaximized()) win.unmaximize()
        win.setContentSize(width, height)
        win.webContents.setZoomFactor(zoom)
        return win.getContentSize()
      }, { width, height, zoom })
      await child.waitForFunction(({ size, zoom }) =>
        Math.abs(window.innerHeight - size[1] / zoom) <= 2 && Math.abs(window.innerWidth - size[0] / zoom) <= 2, { size, zoom })
      const collapsed = await inspectButton(commit)
      assert.ok(collapsed.height >= 36 && collapsed.labelFits && collapsed.onScreen && collapsed.clickable,
        `Collapsed confirm button at ${width}×${height}/${zoom}: ${JSON.stringify(collapsed)}`)
      await todos.locator('summary').click()
      assert.equal(await todos.getByRole('listitem').count(), 2)
      await identity.locator('summary').click()
      const first = identity.getByRole('combobox', { name: /待核对资产/u })
      const peer = identity.getByRole('combobox', { name: /对照并保留的卡/u })
      const options = await first.locator('option').evaluateAll(rows => rows.map(row => row.value).filter(Boolean))
      for (const value of options) {
        await first.selectOption(value)
        if (await peer.locator('option').count() > 1) break
      }
      await peer.selectOption({ index: 1 })
      await identity.getByRole('button', { name: /同一外观，合并到/u }).waitFor()
      await identity.getByRole('button', { name: '分别制作', exact: true }).waitFor()

      await content.evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }))
      const before = await inspectButton(commit)
      const header = await panel.locator('header').first().boundingBox()
      await content.focus()
      await content.press('End')
      await child.waitForFunction(() => {
        const el = document.querySelector('.drama-analysis-content')
        return el && el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2
      })
      const after = await inspectButton(commit)
      const afterHeader = await panel.locator('header').first().boundingBox()
      assert.ok(after.height >= 36 && after.labelFits && after.onScreen && after.clickable,
        `Expanded confirm button at ${width}×${height}/${zoom}: ${JSON.stringify(after)}`)
      assert.ok(Math.abs(after.top - before.top) <= 1 && Math.abs(afterHeader.y - header.y) <= 1)
      const body = await content.boundingBox()
      assert.ok(body.y >= afterHeader.y + afterHeader.height - 1 && body.y + body.height <= after.top)
      console.log(`Verified import preview at ${size.join('×')} / ${zoom * 100}%: ${after.height}px confirm button, full label, scrollable review.`)
      await first.selectOption('')
      await identity.locator('summary').click()
      await todos.locator('summary').click()
    }
  } finally {
    await host.evaluate((win, old) => {
      win.webContents.setZoomFactor(old.zoom)
      win.setBounds(old.bounds)
      if (old.maximized) win.maximize()
    }, previous)
  }
}
