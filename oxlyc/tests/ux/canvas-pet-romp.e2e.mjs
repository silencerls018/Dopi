// Real pointer capture, scene geometry, sprites, and animation hand-offs.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const record = process.env.DOPI_ROMP_CAPTURE
await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-romp', async (first, { base, output }) => {
  const viewport = { width: 1440, height: 960 }
  const context = await first.context().browser().newContext({
    viewport, reducedMotion: 'no-preference',
    ...(record && { recordVideo: { dir: output, size: viewport } }),
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => { if (msg.text().includes('[canvas:pet]')) errors.push(msg.text()) })
  page.setDefaultTimeout(14000)
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, r => r.fulfill({
    path: path.resolve('resources/onboarding-demo', r.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.addInitScript(() => {
    const params = new URL(location.href).searchParams
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', params.get('scale') || '1')
    localStorage.setItem('oxlyc.canvas-puppy-caged.v1', String(params.has('caged')))
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    Math.random = () => Number(params.get('seed') || .68)
  })
  const actor = page.locator('[data-canvas-pet]')
  const cat = page.locator('[data-kitten]')
  const dog = page.locator('button[data-puppy]')
  const shot = name => (record || name === 'failed') && page.screenshot({ path: path.join(output, name + '.png') })
  const snapshot = () => page.evaluate(() => {
    const state = window.petTest.snapshot()
    return [state.nodes.map(n => [n.id, n.position, n.prompt]), state.edges, state.selectedNodeIds, state.canUndo, state.canRedo]
  })
  const open = async query => {
    await page.goto(base + '?handoff&' + query)
    await page.locator('[data-viewport-ready=true]').waitFor()
    await actor.waitFor()
    await dog.waitFor()
    await cat.waitFor()
    await actor.evaluate(el => {
      window.beats = []
      new MutationObserver(() => {
        window.beats.push({ beat: el.dataset.rompBeat, running: !!el.dataset.petRunning, at: Math.round(performance.now()) })
      }).observe(el, { attributes: true, attributeFilter: ['data-romp-beat'] })
    })
    await page.waitForTimeout(170)
  }
  const drag = async (to, cancel = false) => {
    const box = await actor.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * .5)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.mouse.move(780, 105)
  }
  const near = async (animal, cancel = false) => {
    const b = await animal.boundingBox()
    await drag({ x: b.x + b.width / 2 + (animal === dog ? -54 : 46), y: b.y + b.height / 2 }, cancel)
  }
  const beat = async id => {
    await page.waitForFunction(value => window.beats.some(b => b.beat === value), id, { polling: 25 })
  }
  const end = () => page.waitForFunction(() => !document.querySelector('[data-romp], [data-romp-partner]'), undefined, { timeout: 15000 })
  try {
    for (const [animal, name, size] of [[dog, 'dog', 2], [cat, 'cat', 1]]) {
      await open('scale=' + size)
      const before = await snapshot()
      console.log('Before', name, await actor.boundingBox(), await animal.boundingBox())
      await near(animal)
      assert.equal(await actor.getAttribute('data-romp'), name)
      await beat('hat')
      await page.waitForTimeout(260)
      const a = await actor.boundingBox(), b = await animal.boundingBox()
      assert.ok(Math.abs(b.y + b.height - a.y) < a.height * .16, 'Paws stay on the crown')
      assert.ok(Math.abs(b.x + b.width / 2 - a.x - a.width / 2) < a.width * .12)
      await shot(name + '-hat')
      await beat('temper')
      await shot(name + '-fume')
      await beat('frazzled')
      await page.waitForTimeout(330)
      await shot(name + '-blast')
      await beat('chase')
      assert.ok(await page.evaluate(() => window.beats.some(b => b.beat === 'chase' && b.running)))
      await page.waitForTimeout(230)
      await shot(name + '-chase')
      await beat('wipe')
      await page.waitForTimeout(420)
      await shot(name + '-scrub')
      await beat('forgive')
      await page.waitForTimeout(400)
      await shot(name + '-truce')
      await end()
      assert.deepEqual(await snapshot(), before)
      assert.equal(await dog.getAttribute('data-tethered'), 'true')
      console.log('PASS', name, 'climbing, shooing, dirty face, cleanup, reunion')
      const games = animal === dog ? {
        kiss: 'kiss', nap: 'doze', tag: 'truce', mess: 'dirty', wrestle: 'tussle',
        snapshot: 'pawPrint', twins: 'encore', audition: 'takeTwo',
      } : { peekaboo: 'found', copycat: 'copy', pollen: 'achoo' }
      // Both animals share the first six games. Draw the cat-only cards
      // from the tail of her deck after the first climb.
      if (animal === cat) await page.evaluate(() => { Math.random = () => .999 })
      const seen = new Set()
      for (let i = 0; i < Object.keys(games).length; i++) {
        await page.evaluate(() => { window.beats = [] })
        await near(animal)
        const game = await actor.getAttribute('data-romp-game')
        assert.ok(games[game] && !seen.has(game), 'Unexpected repeat or missing game: ' + game)
        seen.add(game)
        await beat(games[game])
        await page.waitForTimeout(270)
        await shot(name + '-' + game)
        await end()
        assert.equal(await dog.getAttribute('data-tethered'), 'true')
      }
      assert.deepEqual(await snapshot(), before)
      assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
      console.log('PASS repeated drags', name, [...seen])
    }
    await page.setViewportSize({ width: 1440, height: 1120 })
    await open('scale=3')
    await near(dog)
    await beat('hat')
    await shot('large')
    await drag({ x: 860, y: 700 })
    await end()
    assert.equal(await page.locator('[data-romp-effect]').count(), 0)
    assert.equal(await dog.getAttribute('data-tethered'), 'true')
    await page.setViewportSize(viewport)
    await open('caged')
    await near(dog)
    assert.equal(await actor.getAttribute('data-romp'), null)
    assert.ok(await dog.getAttribute('data-puppy-cage'))
    await open('')
    await near(dog, true)
    assert.equal(await actor.getAttribute('data-romp'), null)
    await open('seed=.5')
    const stationary = await dog.boundingBox()
    // Advance the idle grace period only. Keep real timers, motion and
    // scheduling so the two pets have to find one another on their own.
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 35000 })
    await beat('approach')
    await beat('waltz')
    assert.equal(await actor.getAttribute('data-romp'), 'dog')
    assert.equal(await dog.getAttribute('data-pose'), 'roll')
    assert.deepEqual(await dog.boundingBox(), stationary)
    await drag({ x: 860, y: 700 })
    await end()
    console.log('PASS spontaneous approach, shared spin and interruption')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open('')
    await near(dog)
    await beat('nest')
    assert.equal(await actor.getAttribute('data-romp-game'), 'nap')
    await shot('still')
    await end()
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
    assert.deepEqual(errors, [])
    console.log('PASS three-times scale, interruptions, cage, cancelled drag and reduced motion')
  } catch (e) {
    console.log(errors, await page.evaluate(() => window.beats), await page.evaluate(() => [...document.querySelectorAll('[data-pet-layer],[data-canvas-pet],[data-puppy],[data-kitten]')].map(el => ({ ...el.dataset }))))
    await shot('failed')
    throw e
  } finally {
    const video = page.video()
    await context.close()
    if (video) await video.saveAs(path.join(output, 'play.webm'))
  }
})
