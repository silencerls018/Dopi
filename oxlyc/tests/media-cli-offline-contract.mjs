// Downloads official releases into an isolated profile; version/help/schema and local login entry run.
// Login uses --no-open and expires after 1s: no browser, completed authentication, account queries,
// canvas writes or generation commands. The real binary must accept login with piped JSON output.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url), root = process.cwd()
const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-cli-contract-'))
for (const key of ['OXLYC_SETTINGS_DIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME']) { process.env[key] = path.join(isolated, key.toLowerCase()); fs.mkdirSync(process.env[key], { recursive: true }) }
for (const key of Object.keys(process.env)) if (/^(XYQ_|NADOU_)/.test(key)) delete process.env[key]
const { installMediaCli } = require(path.join(root, 'dist-electron/catalog/mediaCliInstaller.js'))
const { mediaCliInstallation, runMediaCli, runMediaProcess, mediaCliEnv } = require(path.join(root, 'dist-electron/catalog/mediaCliProcess.js'))
const results = []
for (const provider of ['xiaoyunque', 'nadou']) {
  await installMediaCli(provider)
  const installed = mediaCliInstallation(provider)
  assert.ok(installed)
  const createHelp = await runMediaProcess(installed.binary, ['canvas', 'create', '--help'], { cwd: isolated, env: mediaCliEnv(provider) })
  for (const flag of provider === 'nadou' ? ['--group-id', '--directory-id'] : ['--title', '--request-id', '--team-id', '--wait', '--timeout']) assert.ok(createHelp.stdout.includes(flag), `Missing ${provider} create flag ${flag}`)
  if (provider === 'xiaoyunque') {
    const schema = await runMediaCli(provider, ['canvas', 'command', 'schema', 'create_biz_node'], { semantic: true })
    assert.ok(schema.input_schema.properties.nodeKind.enum.includes('image'))
    const help = await runMediaProcess(installed.binary, ['model', 'describe', '--help'], { cwd: isolated, env: mediaCliEnv(provider) })
    assert.match(help.stdout, /--refresh/)
  } else {
    const profile = await runMediaCli(provider, ['config', 'get'])
    assert.equal((profile.profile || profile).environment, 'prod')
    const example = await runMediaCli(provider, ['canvas', 'function', 'example', '--function-id', 'F_IMAGE_SUBMIT'])
    assert.ok(example.examples.some(item => item.function_id === 'F_IMAGE_SUBMIT'))
    const help = await runMediaProcess(installed.binary, ['canvas', 'function', 'run', '--help'], { cwd: isolated, env: mediaCliEnv(provider) })
    assert.match(help.stdout, /--confirm-estimate-sha256/)
    assert.match(help.stdout, /--receipt-file/)
    await assert.rejects(runMediaCli(provider, ['auth', 'login', '--no-open', '--timeout', '1s'], { timeoutMs: 10_000 }),
      error => error.code === 'LOGIN_TIMEOUT', 'browser login must reach authorization waiting, not INTERACTIVE_REQUIRED')
  }
  results.push({ provider, version: installed.version, installed: true, offlineContract: true })
}
const output = path.join(root, '.artifacts/media-cli-integration')
fs.mkdirSync(output, { recursive: true })
fs.writeFileSync(path.join(output, 'official-offline-contract.json'), JSON.stringify({ results, paidGenerations: 0, realAuthentication: false }, null, 2))
console.log('PASS: verified official installers, versions, offline contracts and Nadou login entry; no completed login or generation')
