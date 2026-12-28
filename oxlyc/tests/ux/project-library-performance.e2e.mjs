// From oxlyc after the production CSS build: node tests/ux/project-library-performance.e2e.mjs [samples]
// 500 projects share one local test pattern and one still. Timings measure React rendering and
// browser media scheduling, excluding desktop startup and project storage. No forced GC.
// Use --measure-only for comparisons against older versions without offscreen recycling.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { withProductionFixture } from './productionFixture.mjs'

const dir = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const measureOnly = args.includes('--measure-only')
const count = Number(args.find((a) => !a.startsWith('--')) ?? 3)
assert.ok(Number.isInteger(count) && count >= 1)
mkdirSync('.tmp', { recursive: true })
const out = mkdtempSync(path.resolve('.tmp', 'library-pressure-'))
console.log('Evidence', out)
const fixture = path.join(dir, 'project-library-performance.fixture.tsx')
const require = createRequire(import.meta.url)
const clip = path.join(out, 'test-clip.webm')
execFileSync(
  require('@ffmpeg-installer/ffmpeg').path,
  [
    '-nostdin',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=480x270:rate=12',
    '-frames:v',
    '8',
    '-c:v',
    'libvpx',
    '-threads',
    '1',
    '-flags:v',
    '+bitexact',
    '-fflags',
    '+bitexact',
    clip,
  ],
  { windowsHide: true },
)
const clipData = 'data:video/webm;base64,' + readFileSync(clip).toString('base64')
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const result = {
  date: new Date(),
  measureOnly,
  count,
  cpu: os.cpus()[0].model,
  os: os.release(),
  node: process.version,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  changes: execFileSync('git', ['status', '--short', '--', 'src/workbench/library'], { encoding: 'utf8' }).trim(),
  fixtureHash: hash(fixture),
  clipHash: hash(clip),
  measureHash: hash(fileURLToPath(import.meta.url)),
  runs: [],
}
const write = () => writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2))

await withProductionFixture(
  path.relative(process.cwd(), fixture),
  path.relative(path.resolve('.artifacts'), path.join(out, 'build')),
  async (host, { base }) => {
    const browser = host.context().browser()
    result.browser = browser.version()
    for (let i = 0; i < count; i++) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
      page.setDefaultTimeout(15000)
      await page.addInitScript((clip) => {
        window.testClip = clip
      }, clipData)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const run = { n: i + 1, errors }
      result.runs.push(run)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Performance.enable')
      const metrics = async () =>
        Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
      const snapshot = () =>
        page.evaluate(() => ({
          projectCards: document.querySelectorAll('[data-project-card]').length,
          dom: document.querySelectorAll('*').length,
          videos: document.querySelectorAll('video').length,
          frames: [...document.querySelectorAll('video')].filter((v) => v.videoWidth && v.readyState >= 2).length,
          size: [innerWidth, innerHeight, devicePixelRatio],
          errors: [...document.querySelectorAll('video')].filter((v) => v.error).length,
        }))
      const first = async () =>
        page.waitForFunction(() => {
          const v = document.querySelector('[data-project-card] video')
          const img = document.querySelector('[data-project-card] img')
          return (
            document.querySelectorAll('[data-project-card]').length === 500 &&
            v?.videoWidth > 0 &&
            v.readyState >= 2 &&
            img?.naturalWidth > 0
          )
        })
      try {
        await page.goto(base, { waitUntil: 'domcontentloaded' })
        await first()
        run.toFirstMediaMs = await page.evaluate(() => performance.now() - window.libraryAudit.started)
        await page.waitForTimeout(800)
        run.initial = await snapshot()
        assert.equal(run.initial.projectCards, 500)
        assert.equal(run.initial.errors, 0)
        if (i === 0) await page.screenshot({ path: path.join(out, 'top.png') })
        const pre = await metrics()
        run.queries = await page.evaluate(async () => {
          const values = [
            ['镜', 500],
            ['镜头', 500],
            ['镜头 1', 100],
            ['镜头 12', 10],
            ['镜头 123', 1],
            ['镜头 1234', 0],
            ['镜头 12', 10],
            ['镜头 1', 100],
            ['镜头', 500],
            ['', 500],
          ]
          const field = document.querySelector('input[type=search]')
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
          const timings = []
          field.focus()
          for (const [query, expected] of values) {
            const start = performance.now()
            set.call(field, query)
            field.dispatchEvent(new Event('input', { bubbles: true }))
            await frame()
            while (document.querySelectorAll('[data-project-card]').length !== expected) {
              if (performance.now() - start > 10000) throw new Error('Filter timed out for ' + query)
              await frame()
            }
            await frame()
            timings.push({ query, expected, ms: performance.now() - start })
          }
          return timings
        })
        const post = await metrics()
        run.queryMs = run.queries.reduce((v, q) => q.ms + v, 0)
        run.queryTaskMs = (post.TaskDuration - pre.TaskDuration) * 1000
        run.queryScriptMs = (post.ScriptDuration - pre.ScriptDuration) * 1000
        run.heapUsedMiB = post.JSHeapUsedSize / 1048576
        const target = page.locator('[data-project-card]').nth(495)
        await target.scrollIntoViewIfNeeded()
        await page.waitForFunction(() => {
          const v = document.querySelectorAll('[data-project-card]')[495]?.querySelector('video')
          return v?.videoWidth > 0 && v.readyState >= 2
        })
        await page.waitForTimeout(500)
        run.bottom = await snapshot()
        run.firstVideoStillMounted = (await page.locator('[data-project-card]').first().locator('video').count()) > 0
        if (i === 0) await page.screenshot({ path: path.join(out, 'bottom.png') })
        await target.focus()
        await page.keyboard.press('Enter')
        const audit = await page.evaluate(() => window.libraryAudit)
        assert.equal(audit.opened, 'proj-495')
        assert.equal(audit.writes, 0)
        assert.deepEqual(errors, [])
        run.ok = true
        console.log(
          JSON.stringify({
            run: i + 1,
            first: run.toFirstMediaMs,
            initial: run.initial,
            queryMs: run.queryMs,
            scriptMs: run.queryScriptMs,
            bottom: run.bottom,
          }),
        )
      } catch (error) {
        run.failure = String(error)
        await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {})
        throw error
      } finally {
        write()
        await cdp.detach()
        await page.close()
      }
    }

    if (!measureOnly) await checkScrollingAndRecovery(host, base, out)
  },
)

async function checkScrollingAndRecovery(page, base, output) {
  const checks = []
  function pass(name, detail) {
    checks.push({ name, detail })
    console.log('PASS', name, detail ?? '')
  }
  page.setDefaultTimeout(10000)
  await page.addInitScript((data) => {
    window.testClip = location.search.includes('badvideo') ? 'data:video/webm;base64,AAAA' : data
    window.failedVideos = []
    window.addEventListener(
      'error',
      (event) => {
        if (event.target instanceof HTMLVideoElement) window.failedVideos.push(event.target)
      },
      true,
    )
  }, clipData)
  await page.setViewportSize({ width: 1280, height: 780 })
  await page.goto(base)
  const cards = page.locator('[data-project-card]')
  const first = cards.first()
  const list = page.locator('.oxlyc-library-page__main')
  await first.locator('video').waitFor()
  const video = await first.locator('video').elementHandle()
  const name = first.locator('.library-project-info').getByText('镜头 000')
  await name.dblclick()
  const input = first.locator('input')
  await input.fill('未提交更名')
  const end = () =>
    list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
  const start = () =>
    list.evaluate((el) => {
      el.scrollTop = 0
    })
  await end()
  await cards.nth(495).locator('video').waitFor()
  assert.equal(await input.inputValue(), '未提交更名')
  assert.ok(await input.evaluate((el) => document.activeElement === el))
  await page.keyboard.press('Escape')
  assert.equal(await input.count(), 0)
  assert.equal(await page.evaluate(() => window.libraryAudit.writes), 0)
  pass('focused rename survives scrolling, Escape cancels')
  await page.evaluate(() => document.activeElement.blur())
  await end()
  await first.locator('video').waitFor({ state: 'detached' })
  await page.waitForFunction((video) => !video.hasAttribute('src') && video.networkState === 0, video)
  pass('offscreen video releases source and network state')
  await start()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  const before = await list.evaluate((el) => el.scrollHeight)
  let peak = 0
  for (let n = 0; n < 30; n++) {
    await list.evaluate((el, n) => {
      el.scrollTop = el.scrollHeight * (n % 2 ? 1 : 0)
    }, n)
    await cards
      .nth(n % 2 ? 495 : 0)
      .locator('video')
      .waitFor()
    peak = Math.max(peak, await page.locator('video').count())
    assert.equal(await list.evaluate((el) => el.scrollHeight), before)
  }
  assert.ok(peak <= 8)
  pass('30 jumps between ends, fixed content height, bounded videos', {
    peak,
    totalVideos: 100,
  })
  await start()
  await page.locator('.library-source-filter button').nth(2).click()
  assert.equal(await cards.count(), 167)
  const search = page.getByRole('searchbox')
  await search.fill('镜头 004')
  assert.equal(await cards.count(), 0)
  await page.locator('.library-empty-state button').click()
  assert.equal(await cards.count(), 167)
  await page.locator('.library-source-filter button').nth(0).click()
  assert.equal(await cards.count(), 500)
  pass('folder count, search intersection, clear query, all sources')
  await page.setViewportSize({ width: 360, height: 760 })
  await page.goto(base + '?theme=light&badvideo=1')
  await first.locator('.library-cover-placeholder').waitFor()
  await page.waitForFunction(
    () =>
      window.failedVideos.length > 0 &&
      window.failedVideos.every((v) => !v.hasAttribute('src') && v.networkState === 0),
  )
  assert.equal(await first.locator('.library-cover-placeholder').count(), 1)
  assert.equal(await first.locator('video').count(), 0)
  assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  const released = await page.evaluate(() => window.failedVideos.length)
  await page.screenshot({ path: path.join(output, 'fallback.png') })
  pass('damaged video fallback, resource release and narrow window', { released })
  assert.equal(await page.evaluate(() => window.libraryAudit.writes), 0)
  await page.goto(base + '?empty=1')
  await page.locator('.library-empty-state').waitFor()
  assert.equal(await cards.count(), 0)
  assert.equal(await page.locator('.library-start-card:enabled').count(), 3)
  assert.equal(await page.evaluate(() => window.libraryAudit.writes), 0)
  pass('empty library shows all three entry points')
  writeFileSync(path.join(output, 'checks.json'), JSON.stringify({ checks }, null, 2))
}
