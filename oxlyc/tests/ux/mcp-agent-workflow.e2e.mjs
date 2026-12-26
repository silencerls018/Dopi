// Isolated real Electron + MCP client. No model, network, user projects or credentials.
// After build: node tests/ux/mcp-agent-workflow.e2e.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'

const root = fileURLToPath(new URL('../../', import.meta.url))
const require = createRequire(import.meta.url)
const options = process.argv.slice(2)
const baseline = options.includes('--baseline')
const modern = options.includes('--modern')
const temp = path.join(root, '.tmp')
mkdirSync(temp, { recursive: true })
const profile = mkdtempSync(path.join(temp, 'mcp-agent-'))
const build = process.env.DOPI_TEST_ELECTRON_MAIN || root
const extra = process.env.DOPI_TEST_SDK_DIR
  ? createRequire(path.resolve(process.env.DOPI_TEST_SDK_DIR, 'package.json')) : require
const { Client } = modern ? extra('@modelcontextprotocol/client') : require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = modern ? extra('@modelcontextprotocol/client/stdio') : require('@modelcontextprotocol/sdk/client/stdio.js')
const encoder = options.includes('--tokens') ? extra('js-tiktoken').getEncoding('o200k_base') : null

async function connect(readOnly = false) {
  const settings = path.join(profile, readOnly ? 'reader' : 'editor')
  const transport = new StdioClientTransport({
    command: require('electron'), args: [build, '--disable-gpu'], cwd: root, stderr: 'pipe',
    env: { OXLYC_MCP_STDIO: '1', OXLYC_SETTINGS_DIR: path.join(profile, 'settings'), OXLYC_CAPABILITY_DIR: path.join(settings, 'caps'),
      OXLYC_ELECTRON_USER_DATA_DIR: path.join(settings, 'electron'), OXLYC_PROJECTS_DIR: path.join(profile, 'projects'),
      DOPI_MCP_READ_ONLY: readOnly ? '1' : '0', DOPI_MCP_PROFILE: options.includes('--canvas') ? 'canvas' : '' },
  })
  transport.stderr?.on('data', chunk => process.stderr.write(chunk))
  const client = new Client({ name: 'dopi-workflow-test', version: '1.0.0' },
    modern ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {})
  try {
    await client.connect(transport)
    return client
  } catch (error) {
    await transport.close()
    throw error
  }
}

const client = await connect()
try {
  const { tools } = await client.listTools()
  const names = tools.map(t => t.name)
  if (options.includes('--canvas')) assert.ok(!names.includes('oxlyc_crew_work'))
  assert.equal(new Set(names).size, names.length)
  const call = async (name, args) => {
    const out = await client.callTool({ name, arguments: args })
    assert.ok(!out.isError, out.content?.[0]?.text)
    return JSON.parse(out.content[0].text)
  }
  const { id: projectId } = await call('oxlyc_create_project', { name: '雾港' })
  assert.ok(projectId)
  const nodes = Array.from({ length: 80 }, (_, i) => ({
    kind: 'text', title: i === 79 ? '渡船靠岸' : '分镜 ' + (i + 1), prompt: '一盏港灯。'.repeat(25) + i,
  }))
  const { ids } = await call('oxlyc_add_nodes', { projectId, nodes })
  assert.equal(ids.length, nodes.length)
  const read = args => call('oxlyc_read_canvas', { projectId, ...args })
  const times = [], transcript = []
  let viewToken
  for (let i = 0; i < 6; i++) {
    const start = performance.now()
    const trace = []
    let offset = 0, found
    do {
      const args = { projectId, ...(baseline ? { offset } : { context: { query: '渡船靠岸' } }) }
      const out = await client.callTool({ name: 'oxlyc_read_canvas', arguments: args })
      assert.ok(!out.isError, out.content[0].text)
      const raw = out.content[0].text
      const page = JSON.parse(raw)
      trace.push(JSON.stringify({ name: 'oxlyc_read_canvas', arguments: args }), raw)
      viewToken = page.viewToken
      found = page.nodes.find(node => node.title === '渡船靠岸')
      offset = page.nextOffset
    } while (!found && offset != null && trace.length < 200)
    assert.equal(found?.id, ids.at(-1))
    if (i > 0) {
      times.push(performance.now() - start)
      transcript.push(trace)
    }
  }
  const mean = values => Number((values.reduce((a, b) => a + b) / values.length).toFixed(2))
  console.log(JSON.stringify({
    scenario: 'exact title, last of 80', baseline, modern, tools: names.length, catalogBytes: Buffer.byteLength(JSON.stringify(tools)),
    ...(encoder && { catalogTokens: encoder.encode(JSON.stringify(tools), [], []).length }),
    measured: times.length, meanCalls: mean(transcript.map(t => t.length / 2)), meanMs: mean(times),
    meanBytes: mean(transcript.map(t => Buffer.byteLength(t.join('')))),
    ...(encoder && { meanTokens: mean(transcript.map(t => t.reduce((n, text) => n + encoder.encode(text, [], []).length, 0))) }),
  }))
  if (!baseline) {
    assert.ok(names.includes('oxlyc_generation_status'))
    const conditional = await call('oxlyc_read_canvas', { projectName: '雾港', context: { query: '渡船靠岸', since: viewToken } })
    assert.equal(conditional.projectId, projectId)
    assert.equal(conditional.unchanged, true)
    const selected = await call('oxlyc_list_projects', { query: '雾港' })
    assert.equal(selected.exactMatches, 1)
    const template = (await client.listResourceTemplates()).resourceTemplates.find(t => t.uriTemplate.includes('{projectId}'))
    const resource = await client.readResource({ uri: template.uriTemplate.replace('{projectId}', projectId) })
    assert.equal(JSON.parse(resource.contents[0].text).totalNodes, 80)
    assert.ok((await client.getPrompt({ name: 'dopi-review-canvas', arguments: { projectId } })).messages.length)
    const [one, two] = ids
    const operations = [{ type: 'update', nodeId: one, title: '栈桥' }, { type: 'update', nodeId: two, title: '港口' }]
    const edit = options => call('oxlyc_edit_canvas', { projectId, operations, ...options })
    const preview = await edit({ dryRun: true })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.impact.nodes.updated.count, 2)
    assert.equal((await read({ nodeId: one })).title, nodes[0].title)
    const written = await edit({ ifRevision: preview.revision })
    assert.equal(written.verification, 'matched')
    const stale = await client.callTool({ name: 'oxlyc_delete_nodes',
      arguments: { projectId, nodeIds: [one], ifRevision: preview.revision } })
    assert.equal(stale.isError, true)
    assert.equal(stale.structuredContent.code, 'revision_changed')
    const check = await read({ context: { nodeIds: [one, two] } })
    assert.deepEqual(check.nodes.map(node => node.title), ['栈桥', '港口'])
    const reader = await connect(true)
    try {
      const limited = (await reader.listTools()).tools
      assert.ok(limited.every(t => t.annotations?.readOnlyHint))
      assert.ok(!limited.some(t => t.name === 'oxlyc_generate'))
      const denied = await reader.callTool({ name: 'oxlyc_delete_nodes', arguments: { projectId, nodeIds: [one] } })
        .catch(error => ({ isError: error.code === -32602 }))
      assert.equal(denied.isError, true)
      const verify = await reader.callTool({ name: 'oxlyc_read_canvas', arguments: { projectId, nodeId: one } })
      assert.ok(!verify.isError, verify.content[0].text)
      assert.equal(JSON.parse(verify.content[0].text).title, '栈桥')
    } finally {
      await reader.close()
    }
    const deletion = { projectId, nodeIds: [one, two] }
    const previewDelete = await call('oxlyc_delete_nodes', { ...deletion, dryRun: true })
    const applied = await call('oxlyc_delete_nodes', { ...deletion, ifRevision: previewDelete.revision })
    assert.equal(applied.verification, 'matched')
    assert.equal((await read({ context: {} })).totalNodes, 78)
    console.log('PASS workflow, preview, conflict, verification, resources, prompts, isolated read-only client')
  }
} finally {
  await client.close()
}
