/* global window, document */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { execPath } from 'node:process'
import { withProductionFixture } from './productionFixture.mjs'

// The shared browser harness serves this generated stylesheet after a fresh checkout too.
if (!existsSync('public/tailwind.generated.css')) {
  execFileSync(execPath, ['scripts/build-tailwind.mjs', '--minify'], { stdio: 'inherit' })
}

const hero = {
  id: 'hero',
  kind: 'asset',
  title: 'Hero',
  position: { x: 0, y: 0 },
  result: { id: 'portrait', type: 'image', url: 'oxlyc-local://asset/fixture/images/hero.png', createdAt: 1 },
}
const shot = {
  id: 'shot',
  kind: 'video',
  title: '窗边',
  position: { x: 600, y: 0 },
  status: 'idle',
  prompt: '雨落在湖面上。',
  meta: {
    modelKey: 'seedance-2.0-standard',
    modelVendor: 'sixhome',
    vendor: 'sixhome',
    archetype: { id: 'sixhome-video', modeId: 'reference' },
    duration: 5,
    resolution: '720p',
    aspect_ratio: '16:9',
  },
}
const scenario = {
  projectId: 'fixture',
  nodeId: shot.id,
  canvas: { id: 'scene', name: '湖边', snapshot: { nodes: [shot, hero], edges: [], groups: [] } },
}

// Visibility alone does not catch a grip, overlay or clipped flex row stealing input.
async function verifyLayout(dialog) {
  const failures = await dialog.evaluate((root) => {
    const panel = root.querySelector('section').getBoundingClientRect()
    const controls = root.querySelector('[data-expanded-composer-controls]')
    const grips = [...root.querySelectorAll('[data-resize-corner]')]
    const targets = [...controls.querySelectorAll('button'), ...root.querySelectorAll('section > header button'), ...grips]
    const failures = []
    for (const button of targets) {
      const rect = button.getBoundingClientRect()
      const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      const inside =
        rect.left >= panel.left && rect.right <= panel.right && rect.top >= panel.top && rect.bottom <= panel.bottom
      if (!inside || !button.contains(center)) failures.push(button.getAttribute('aria-label') || button.className)
      if (!grips.includes(button) && grips.some(grip => {
        const edge = grip.getBoundingClientRect()
        return rect.left < edge.right && rect.right > edge.left && rect.top < edge.bottom && rect.bottom > edge.top
      })) failures.push('Resize grip overlaps ' + button.getAttribute('aria-label'))
    }
    const editor = root.querySelector('[data-canvas-text-scroll]').getBoundingClientRect()
    if (editor.height < 24 || editor.width < 80) failures.push('No room to edit the prompt')
    return failures
  })
  assert.deepEqual(failures, [])
}

await withProductionFixture(
  'tests/ux/inline-video-generate.fixture.tsx',
  'expanded-prompt-controls',
  async (page, { base }) => {
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url === base + '/scenario.json') return route.fulfill({ json: scenario })
      if (url.startsWith(base + '/')) return route.continue()
      return route.abort()
    })
    await page.goto(base)
    page.setDefaultTimeout(8000)
    const inline = page.locator('article.node-inline-composer')
    const dialog = page.locator('[data-expanded-node-prompt]')
    const editor = dialog.locator('.ProseMirror')
    const controls = dialog.locator('[data-expanded-composer-controls]')
    const model = controls.locator('.node-inline-composer__model')
    const smart = controls.locator('[data-smart-reference-trigger]')
    const generate = controls.locator('[data-inline-generate]')
    const panel = page.locator('[data-generation-parameter-panel]')
    async function dismiss(popup) {
      await popup.waitFor()
      await page.keyboard.press('Escape')
      await popup.waitFor({ state: 'hidden' })
      assert.ok(await dialog.isVisible(), 'Escape must dismiss only the topmost popup')
    }
    const actionIcons = (scope) => scope.locator('[data-smart-reference-trigger] > svg, [data-inline-generate] > svg')
      .evaluateAll(icons => icons.map(icon => [icon.getAttribute('class'), icon.dataset.dotKind || icon.dataset.media]))
    const normalIcons = await actionIcons(inline)
    assert.equal(normalIcons.length, 2)
    await inline.locator('[data-inline-expand]').click()
    await editor.waitFor()
    assert.deepEqual(await actionIcons(controls), normalIcons)
    assert.ok(await generate.evaluate(button =>
      parseFloat(getComputedStyle(button).borderRadius) >= button.offsetHeight / 2))
    assert.ok(await generate.isDisabled(), 'Reference mode requires an image')
    assert.match(await model.innerText(), /2\.0/)
    await model.click()
    const search = page.getByRole('textbox', { name: '搜索', exact: true })
    await dismiss(search)
    await model.click()
    await search.fill('Seedance 2.5')
    await page.getByRole('option').click()
    assert.match(await model.innerText(), /2\.5/)
    await controls.locator('[data-inline-summary]').click()
    await panel.waitFor()
    await page.setViewportSize({ width: 510, height: 450 })
    await page.waitForFunction(() => {
      const rect = document.querySelector('[data-generation-parameter-panel]')?.getBoundingClientRect()
      return (
        rect && rect.left >= 0 && rect.right <= window.innerWidth && rect.top >= 0 && rect.bottom <= window.innerHeight
      )
    })
    for (const name of [/^9:16$/, /^480p$/, /^20s?$/]) await panel.getByRole('button', { name }).click()
    await dismiss(panel)
    await page.setViewportSize({ width: 1100, height: 800 })
    await controls.locator('[data-inline-advanced]').click()
    await dismiss(panel)

    await editor.fill('[素材引用]')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('@青龙 青龙：披着旧战甲。')
    await smart.click()
    await dismiss(page.locator('[data-magic-reference-popover]'))
    assert.ok(await generate.isDisabled())
    await editor.fill('@Hero 走到窗边。')
    assert.deepEqual(await page.evaluate(() => window.fixtureEdges()), [])
    await smart.click()
    await dialog.locator('.ProseMirror [data-asset-mention]').waitFor()
    assert.deepEqual(await page.evaluate(() => window.fixtureEdges().map((edge) => edge.source)), [hero.id])
    assert.equal(await dialog.locator('[data-asset-reference-tile]').count(), 1)
    assert.ok(await generate.isEnabled())
    await smart.hover()
    await page.mouse.down()
    await controls.locator('[data-smart-reference-trigger][aria-pressed="true"]').waitFor({ timeout: 6000 })
    await page.mouse.up()
    await verifyLayout(dialog)

    const corner = dialog.locator('[data-resize-corner="se"]')
    const section = dialog.locator('section')
    const start = await section.boundingBox()
    await corner.hover()
    await page.mouse.down()
    await page.mouse.move(start.x + start.width + 220, start.y + start.height + 170, { steps: 5 })
    await page.mouse.up()
    const larger = await section.boundingBox()
    assert.ok(larger.width > start.width && larger.height > start.height)
    await verifyLayout(dialog)
    await corner.hover()
    await page.mouse.down()
    await page.mouse.move(larger.x + 50, larger.y + 50, { steps: 5 })
    await page.mouse.up()
    const smaller = await section.boundingBox()
    assert.ok(smaller.width < larger.width && smaller.height < larger.height)
    await verifyLayout(dialog)
    await page.setViewportSize({ width: 440, height: 520 })
    for (const dock of ['bottom', 'right', 'top', 'left']) {
      await dialog.locator('[data-reference-dock-button]').click()
      await dialog.locator('[data-reference-dock="' + dock + '"]').waitFor()
      await verifyLayout(dialog)
    }
    await dialog.locator('[data-canvas-text-scroll]').first().hover()
    await page.keyboard.down('Control')
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    await dialog.locator('header').filter({ hasText: '200%' }).waitFor()
    await dialog.locator('[data-reference-dock-button]').click()
    await verifyLayout(dialog)
    await page.setViewportSize({ width: 360, height: 440 })
    await generate.locator('.expanded-prompt__action-label').waitFor()
    await verifyLayout(dialog)
    await page.setViewportSize({ width: 440, height: 520 })
    await smart.locator('.expanded-prompt__action-label').waitFor()
    await verifyLayout(dialog)
    await controls.locator('[data-inline-summary]').click()
    await dismiss(panel)
    assert.deepEqual(await page.evaluate(() => window.audit), { grants: [], runs: [] })

    // Type and immediately submit without manually blurring or collapsing the editor.
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('镜头缓慢推进。')
    await generate.click()
    await page.waitForFunction(() => window.audit.runs.length > 0, null, { timeout: 8000 })
    const { grants, runs } = await page.evaluate(() => window.audit)
    assert.deepEqual(grants, [{ nodeIds: [shot.id] }])
    assert.equal(runs.length, 1)
    const { request, vendor } = runs[0]
    assert.equal(vendor, 'sixhome')
    assert.equal(request.extras.modelKey, 'seedance-2.5')
    assert.equal(request.extras.duration, 20)
    assert.equal(request.extras.aspect_ratio, '9:16')
    assert.equal(request.extras.resolution, '480p')
    assert.deepEqual(request.extras.archetypeInput.reference_image_urls, [hero.result.url])
    assert.match(request.prompt, /@图1.*走到窗边。镜头缓慢推进。/)
    assert.ok(await dialog.isVisible())
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.match(await inline.locator('.node-inline-composer__model').innerText(), /2\.5/)
    const summary = await inline.locator('[data-inline-summary]').innerText()
    for (const value of ['9:16', '480p', '20s']) assert.ok(summary.includes(value), summary)
    assert.equal(await inline.locator('[data-smart-reference-trigger]').getAttribute('aria-pressed'), 'true')
    assert.equal(await inline.locator('[data-asset-reference-tile]').count(), 1)
    assert.equal(await inline.locator('.ProseMirror [data-asset-mention]').count(), 1)
    assert.match(await inline.locator('.ProseMirror').innerText(), /走到窗边。镜头缓慢推进。/)
    console.log(
      'PASS: expanded video controls, Escape, smart linking, resizing, one offline submission and inline sync.',
    )

    // A missing upstream image requires an explicit decision before any spend authorization.
    scenario.canvas.snapshot = {
      nodes: [shot, { id: 'pending', kind: 'image', title: '湖边', prompt: '湖边木屋', position: { x: 0, y: 0 } }],
      edges: [{ id: 'pending-shot', source: 'pending', target: shot.id, mode: 'character_ref' }],
      groups: [],
    }
    await page.setViewportSize({ width: 1100, height: 800 })
    await page.reload()
    await inline.locator('[data-inline-expand]').click()
    await page.setViewportSize({ width: 440, height: 520 })
    await generate.click()
    const plan = page.locator('[data-batch-plan-overlay]')
    await plan.getByRole('button').last().click({ trial: true })
    await dismiss(plan)
    await generate.click()
    await plan.getByRole('button', { name: '取消', exact: true }).click()
    await plan.waitFor({ state: 'hidden' })
    assert.ok(await dialog.isVisible())
    assert.deepEqual(await page.evaluate(() => window.audit), { grants: [], runs: [] })
    console.log('PASS: cancelling upstream generation by Escape or click issues no grants or requests.')
  },
)
