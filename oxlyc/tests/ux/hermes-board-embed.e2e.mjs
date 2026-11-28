import { preview } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
const output = path.resolve(process.env.OXLYC_HERMES_TEST_OUTPUT || '.tmp/hermes-board')
fs.mkdirSync(output, { recursive: true })
const server = await preview({
  configFile: false,
  build: { outDir: path.resolve(process.env.OXLYC_HERMES_DESKTOP_DIST || '.generated/hermes-desktop') },
  preview: { host: '127.0.0.1', port: 0 },
})
let browser
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.addEventListener('message', (event) => {
      const m = event.data
      if (m?.channel !== 'oxlyc-hermes-capabilities' || m.kind !== 'api') return
      const url = new URL(m.payload.path, 'http://localhost')
      let result = {}
      if (url.pathname.endsWith('/board'))
        result = {
          columns: ['triage', 'todo', 'ready', 'running', 'blocked', 'done'].map((name) => ({
            name,
            tasks:
              name === 'ready'
                ? [
                    {
                      id: 't_smoke',
                      title: 'Official board smoke task',
                      status: 'ready',
                      assignee: 'film-director',
                      priority: 2,
                    },
                  ]
                : [],
          })),
          tenants: [],
          assignees: ['film-director'],
          latest_event_id: 1,
          now: Date.now() / 1000,
        }
      if (url.pathname.endsWith('/boards'))
        result = { boards: [{ slug: 'oxlyc-smoke', name: 'Smoke project', counts: {} }], current: 'oxlyc-smoke' }
      if (url.pathname.endsWith('/profiles')) result = { profiles: [] }
      if (url.pathname.endsWith('/projects')) result = { projects: [] }
      if (url.pathname.endsWith('/orchestration')) result = { default_assignee: '', mode: 'manual' }
      if (url.pathname.endsWith('/tasks/t_smoke'))
        result = {
          task: {
            id: 't_smoke',
            title: 'Official board smoke task',
            status: 'ready',
            body: 'Task detail from API',
            assignee: 'film-director',
          },
          runs: [],
          comments: [],
          events: [],
          attachments: [],
          links: { parents: [], children: [] },
        }
      window.postMessage({ channel: m.channel, kind: 'response', id: m.id, ok: true, result }, '*')
    })
  })
  await page.goto(`${server.resolvedUrls.local[0]}?embed=kanban&board=oxlyc-smoke`)
  await page.getByText('Official board smoke task', { exact: true }).waitFor({ timeout: 20000 })
  await page.getByText('Official board smoke task', { exact: true }).click()
  await page
    .getByText('Task detail from API', { exact: true })
    .waitFor({ timeout: 10000 })
    .catch(async (error) => {
      console.error(errors, await page.locator('body').innerText())
      await page.screenshot({ path: path.join(output, 'board.png') })
      throw error
    })
  assert.deepEqual(errors, [])
  await page.screenshot({ path: path.join(output, 'board.png') })
  console.log('Official board and task drawer rendered successfully')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
