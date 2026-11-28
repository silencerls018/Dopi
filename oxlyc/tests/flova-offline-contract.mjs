// Official pinned CLI against a loopback read-only fixture. No real credentials or generation commands.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
const root = process.cwd(), bin = path.resolve(process.env.OXLYC_FLOVA_OFFLINE_BINARY || '.artifacts/provider-feasibility/flova-v0.0.15-offline/flova.exe')
assert.ok(fs.existsSync(bin), 'Provide the pinned official Flova 0.0.15 binary via OXLYC_FLOVA_OFFLINE_BINARY')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-flova-contract-')), requests = []
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk
  requests.push({ method: req.method, path: req.url, body: body ? JSON.parse(body) : null })
  if (!['/api/agent/v3/user', '/api/agent/v3/projects', '/api/agent/v3/generation/capabilities'].includes(req.url)) { res.writeHead(404); res.end('{}'); return }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ code: 0, message: 'success', data: req.url.endsWith('/projects') ? { projects: [] } : req.url.endsWith('/user') ? { user_id: 'fixture-user' } : { models: [{ model_key: 'fixture-model', name: 'Fixture' }] } }))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const env = { ...process.env, FLOVA_CONFIG_DIR: temp, FLOVA_HOME: temp, FLOVA_UPDATE_BASE_URL: `http://127.0.0.1:${server.address().port}` }
for (const key of ['FLOVA_API_TOKEN', 'FLOVA_API_BASE', 'FLOVA_ADMIN_API_BASE', 'FLOVA_PROFILE', 'FLOVA_ENV_NAME']) delete env[key]
async function run(args, stdin = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: temp, env, windowsHide: true }); let stdout = '', stderr = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('Offline CLI timeout')) }, 15_000)
    child.stdout.on('data', d => stdout += d); child.stderr.on('data', d => stderr += d)
    child.on('error', reject); child.on('close', code => { clearTimeout(timer); if(code !== 0)reject(new Error(stderr || stdout)); else resolve(JSON.parse(stdout)) })
    child.stdin.end(stdin)
  })
}
try {
  const version = await run(['version']); assert.match(JSON.stringify(version), /0\.0\.15/)
  assert.equal((await run(['auth', 'status'])).data.token_stored, false)
  const login = await run(['auth', 'login'], 'isolated-fixture-token\n')
  assert.equal(path.resolve(login.data.credentials_path), path.join(temp, 'credentials.yaml'))
  assert.equal((await run(['auth', 'status'])).data.token_stored, true)
  const flags = ['--api-base', `http://127.0.0.1:${server.address().port}/api/agent/v3`, '--api-version', 'v3']
  for (const args of [['account', 'user'], ['model', 'list', '--media-type', 'image'], ['model', 'describe', 'fixture-model', '--media-type', 'image'], ['project', 'list', '--page', '1', '--page-size', '100']]) assert.equal((await run([...args, ...flags])).code, 0)
  await run(['auth', 'logout']); assert.equal((await run(['auth', 'status'])).data.token_stored, false)
  assert.equal(requests.filter(r => r.path === '/api/agent/v3/generation/capabilities').length, 2)
  assert.equal(requests.some(r => /chat|run|create|generate|upload/.test(r.path)), false)
  const out = path.join(root, '.artifacts/creative-media'); fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'flova-offline-contract.json'), JSON.stringify({ passed: true, version, requests, schemaOrigin: 'local fixture; not a live account catalog', paidGeneration: false }, null, 2))
  console.log('PASS: official Flova 0.0.15 isolated auth storage, V3 model/project read commands and logout; fixture server only; paid generations: 0')
} finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }) }
