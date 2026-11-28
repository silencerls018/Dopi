// Offline contract against an installed, pinned official package. Every generation is --dry-run.
// Usage: node tests/oiioii-official-cli.contract.mjs /absolute/path/to/@oiioii/cli/dist/cli.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const entry = path.resolve(process.argv[2] || '')
assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(entry), '../package.json'))).version, '0.1.11')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oiioii-official-contract-'))
const output = path.resolve('.artifacts/oiioii-integration/official-contract.json')
const shim = path.join(temp, 'fetch.mjs'), calls = path.join(temp, 'calls.jsonl')
const pricing = (id, method, model, extra = {}) => ({ id, mcp_method_name: method, model, name: model, points_cost: 1,
  sizes: [], aspect_ratios: [], durations: [], tags: [], description_i18n: {}, sort_order: id, ...extra })
const pricings = [
  pricing(10, 'generate_image_seedream45', 'seedream45', { sizes: ['2k', '4k'], aspect_ratios: ['1:1', '16:9'], reference_image_count_max: 8 }),
  pricing(20, 'generate_video_seedance20', 'seedance20', { sizes: ['720p'], aspect_ratios: ['16:9'], durations: ['4-6'], reference_image_count_max: 9 }),
  pricing(30, 'generate_music_suno', 'v5'),
  pricing(40, 'generate_music_seed_audio', 'seed-audio-1.0', { input_capabilities: ['text', 'image', 'audio'] }),
]
// No fall-through to the real network, even for telemetry or a future CLI protocol change.
fs.writeFileSync(shim, `import fs from 'node:fs'; globalThis.fetch=async(input,init)=>{
const url=new URL(typeof input==='string'?input:input.url);fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({path:url.pathname,method:init?.method})+'\\n');
if(url.pathname==='/points/mcp_model_pricings')return new Response(JSON.stringify({code:'SUCCESS',data:{pricings:${JSON.stringify(pricings)}}}),{status:200,headers:{'content-type':'application/json'}});
throw new Error('Offline contract rejects unexpected network request: '+url.pathname);};`)
const env = { ...process.env, OIIOII_CONFIG_DIR: path.join(temp, 'config'), OIIOII_API_KEY: 'oii_sk_offline_fixture', OIIOII_BASE_URL: 'https://api.oiioii.ai', OIIOII_TELEMETRY_DISABLED: '1' }
for (const key of ['OIIOII_WORKSPACE_ID', 'OIIOII_GENERATION_TRANSPORT', 'NODE_OPTIONS']) delete env[key]
const run = args => {
  assert.ok(args[0] === 'inspect' || args.includes('--dry-run'), 'Never submit a generation in this test')
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(shim).href, entry, ...args, '--json'], { env, cwd: temp, windowsHide: true, encoding: 'utf8', timeout: 20000 })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const envelope = JSON.parse(result.stdout); assert.equal(envelope.ok, true, result.stdout); return envelope.data
}
const { oiioiiGenerationArgs } = require('../dist-electron/catalog/oiioiiJobs.js')
const { oiioiiArchetype } = require('../dist-electron/catalog/oiioiiSchema.js')
const rows = run(['inspect', 'models']).models
assert.equal(rows.length, 4)
const cases = [
  [10, {}, { image: [], video: [], audio: [] }],
  [10, { resolution: '4k', aspect_ratio: '16:9' }, { image: ['hogi://image/source'], video: [], audio: [] }],
  [20, { duration: 6, resolution: '720p', aspect_ratio: '16:9' }, { image: [], video: [], audio: [] }],
  [20, { duration: 5 }, { image: ['hogi://image/source'], video: [], audio: [] }],
  [20, { duration: 4 }, { image: ['hogi://image/a', 'hogi://image/b'], video: ['hogi://video/source'], audio: ['hogi://audio/source'] }],
  [30, { instrumental: true }, { image: [], video: [], audio: [] }],
  [40, {}, { image: ['hogi://image/source'], video: [], audio: [] }],
  [40, {}, { image: [], video: [], audio: ['hogi://audio/source'] }],
]
const checked = cases.map(([id, params, refs]) => {
  const model = rows.find(row => row.id === id)
  assert.ok(oiioiiArchetype('oiioii-'+id, { oiioiiModel: model }), 'Official catalog projects into canvas controls')
  const args = ['--workspace', '00000000-0000-4000-8000-000000000001', ...oiioiiGenerationArgs(model, 'Offline fixture prompt', params, refs), '--dry-run']
  const data = run(args); assert.equal(data.valid, true)
  return { args, resolved: data.resolved }
})
const requests = fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse)
assert.ok(requests.every(request => request.path === '/points/mcp_model_pricings'))
fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, JSON.stringify({ passed: true, officialCli: '0.1.11', network: 'intercepted and denied except fixture catalog', paidGeneration: false, checked, requests }, null, 2))
console.log(`PASS: official CLI 0.1.11 catalog and ${checked.length} dry-run image/video/audio/reference requests; no network or paid generation`)
