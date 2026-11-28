// Real Electron + production login runner + pinned official CLI. Only auth endpoints are fixtures.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const require = createRequire(import.meta.url), root = process.cwd()
const binary = path.resolve(process.env.OXLYC_FLOVA_OFFLINE_BINARY || '.artifacts/provider-feasibility/flova-v0.0.15-offline/flova.exe')
assert.ok(fs.existsSync(binary), 'Provide the pinned official Flova binary via OXLYC_FLOVA_OFFLINE_BINARY')
const childMode = process.argv.includes('--flova-browser-contract-child')
if (!childMode) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-flova-browser-contract-'))
  const env = { ...process.env, OXLYC_FLOVA_CONTRACT_ROOT: temp }; delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(require('electron'), [fileURLToPath(import.meta.url), '--flova-browser-contract-child'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr)
  const timeout = setTimeout(() => { child.kill(); process.exitCode = 1 }, 45_000)
  child.once('error', error => { clearTimeout(timeout); console.error(error); process.exitCode = 1 })
  child.once('close', code => { clearTimeout(timeout); process.exitCode = code ?? 1; fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })
} else {
  // Electron must finish evaluating its ESM entry before app.ready can fire.
  void (async () => {
  const { app } = require('electron')
  const temp = process.env.OXLYC_FLOVA_CONTRACT_ROOT
  app.setPath('userData', path.join(temp, 'electron'))
  await app.whenReady()
  const { runFlovaBrowserLogin } = require(path.join(root, 'dist-electron/catalog/flovaBrowserLogin.js'))
  const requests = [], opened = []; let pending = false
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    requests.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : null })
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/api/agent/v3/cli_auth/start') {
      res.end(JSON.stringify({ code: 0, data: { session_id: 'fixture-session', user_code: 'FIXTURE', verification_url: 'https://www.flova.ai/cli/authorize?session_id=fixture', interval: 1 } }))
    } else if (req.url === '/api/agent/v3/cli_auth/poll') {
      if (pending) return // A stalled auth server must not prevent local cancellation/timeout.
      res.end(JSON.stringify({ code: 0, data: { status: 'authorized', token: 'isolated-fixture-token' } }))
    } else { res.writeHead(404); res.end('{}') }
  })
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const env = { ...process.env }
    for (const key of Object.keys(env)) if (key.startsWith('FLOVA_')) delete env[key]
    Object.assign(env, { FLOVA_CONFIG_DIR: temp, FLOVA_HOME: temp, FLOVA_API_BASE: `http://127.0.0.1:${server.address().port}/api/agent/v3`, FLOVA_UPDATE_BASE_URL: `http://127.0.0.1:${server.address().port}` })
    const result = await runFlovaBrowserLogin(binary, { cwd: temp, env, timeoutMs: 15_000, openExternal: async url => { opened.push(url) } })
    assert.equal(result.token_stored, true)
    assert.equal(path.resolve(result.credentials_path), path.join(temp, 'credentials.yaml'))
    assert.ok(fs.existsSync(result.credentials_path))
    assert.deepEqual(opened, ['https://www.flova.ai/cli/authorize?session_id=fixture'])
    assert.deepEqual(requests.filter(r => r.path !== '/latest.txt').map(r => [r.method, r.path]), [['POST', '/api/agent/v3/cli_auth/start'], ['POST', '/api/agent/v3/cli_auth/poll']])
    assert.deepEqual(requests[1].body, { session_id: 'fixture-session', user_code: 'FIXTURE' })
    pending = true
    for (const mode of ['browser-failure', 'timeout']) {
      const directory = path.join(temp, mode); fs.mkdirSync(directory)
      await assert.rejects(runFlovaBrowserLogin(binary, { cwd: directory, env: { ...env, FLOVA_CONFIG_DIR: directory, FLOVA_HOME: directory }, timeoutMs: mode === 'timeout' ? 2500 : 15_000,
        openExternal: async () => { if (mode === 'browser-failure') throw new Error('Fixture browser unavailable') },
      }), mode === 'timeout' ? /登录超时/ : /默认浏览器/)
      assert.equal(fs.existsSync(path.join(directory, 'credentials.yaml')), false)
    }
    const output = path.join(root, '.artifacts/creative-media'); fs.mkdirSync(output, { recursive: true })
    fs.writeFileSync(path.join(output, 'flova-browser-login-contract.json'), JSON.stringify({ passed: true, electron: process.versions.electron, transport: 'real PTY and official CLI', authServer: 'loopback fixture', tokenSuppliedOnStdin: false, authorizationLinksOpened: opened.length, cancellationAndTimeoutPassed: true, requests, paidGeneration: false }, null, 2))
    console.log('PASS: Electron + official Flova CLI browser login without stdin token, isolated credentials, browser failure cleanup and timeout; paid generations: 0')
  } catch (error) { console.error(error); process.exitCode = 1 }
  finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
    // Let ConPTY release its worker, then verify no auth child is needed to keep the app alive.
    await new Promise(resolve => setTimeout(resolve, 1500))
    app.exit(process.exitCode || 0)
  }
  })().catch(error => { console.error(error); require('electron').app.exit(1) })
}
