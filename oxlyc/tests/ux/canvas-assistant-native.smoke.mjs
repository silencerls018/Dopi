// Actual installed Hermes MCP discovery and execution, isolated home, no model calls.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const source = process.env.CANVAS_TEST_HERMES_SOURCE || path.join(process.env.LOCALAPPDATA, 'hermes/hermes-agent')
const python = process.env.CANVAS_TEST_PYTHON || path.join(process.env.LOCALAPPDATA, 'hermes/tools/python-3.14.9+20261021-win32-x64/python.exe')
assert.ok(fs.existsSync(python) && fs.existsSync(path.join(source, 'run_agent.py')), 'Set CANVAS_TEST_PYTHON and CANVAS_TEST_HERMES_SOURCE to an installed Hermes runtime')
const output = path.resolve('.artifacts/canvas-assistant-native')
fs.mkdirSync(output, { recursive: true })
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-native-'))
const bundle = path.join(output, 'protocol.cjs')
await build({ stdin: { contents: `export { createMcpProtocol } from './electron/capabilityCore/mcpProtocol'; export { editCanvas } from './electron/capabilityCore/canvasEditing'; export { canvasAssistantConfig } from './electron/ai/hermes/canvasAssistantConfig'; export { CANVAS_ASSISTANT_METHODS } from './electron/shared/canvasAssistant';`, resolveDir: process.cwd() }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs' })
const { createMcpProtocol, editCanvas, canvasAssistantConfig, CANVAS_ASSISTANT_METHODS } = require(bundle)
let graph = { nodes: [{ id: 'one', kind: 'text', title: '原名称', prompt: '原文保持。', position: { x: 0, y: 0 } }], edges: [], groups: [] }
const token = 'isolated-native-test'
const server = http.createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return }
  if (req.method !== 'POST') { res.writeHead(405).end(); return }
  let raw = ''; for await (const chunk of req) raw += chunk
  const message = JSON.parse(raw)
  if (message.id === undefined) { res.writeHead(202).end(); return }
  const protocol = createMcpProtocol({ send: () => {}, allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true, isAppOpen: () => true,
    invoke: async (method, args) => {
      assert.equal(args.projectId, 'test-project')
      assert.equal(method, 'canvas.edit')
      const edited = editCanvas(graph, args.operations); graph = edited.snapshot; return { results: edited.results }
    },
  })
  const result = await new Promise(resolve => { protocol.collectResponse(resolve); protocol.handleIncoming(message) })
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(result))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const config = canvasAssistantConfig({}, 'canvas_test', `http://127.0.0.1:${server.address().port}/mcp/canvas`, token)
fs.writeFileSync(path.join(home, 'config.yaml'), require('yaml').stringify(config))
const script = path.join(output, 'probe.py')
fs.writeFileSync(script, `import json, os, site
if os.environ.get('CANVAS_TEST_SITE'): site.addsitedir(os.environ['CANVAS_TEST_SITE'])
from hermes_cli.config import load_config
from hermes_cli.tools_config import _get_platform_tools
from tools.mcp_tool_discovery import register_mcp_servers
from tools.registry import registry
from model_tools import get_tool_definitions
config = load_config()
registered = register_mcp_servers(config['mcp_servers'])
enabled = _get_platform_tools(config, 'api_server')
schemas = get_tool_definitions(enabled_toolsets=list(enabled), quiet_mode=True)
names = [s['function']['name'] for s in schemas]
assert any(n.endswith('oxlyc_scene_canvas') for n in names), (enabled, names, registered)
assert any(n.endswith('oxlyc_edit_canvas') for n in names), (enabled, names, registered)
assert all(n.startswith('mcp__canvas_test__oxlyc_') for n in names), names
assert not any('crew_' in n or 'create_project' in n or n == 'terminal' for n in names), names
tool = next(n for n in names if n.endswith('oxlyc_edit_canvas'))
result = registry.get_entry(tool).handler({'projectId': 'test-project', 'operations': [{'type': 'update', 'nodeId': 'one', 'title': 'Hermes 实际修改', 'position': {'x': 120, 'y': 80}}]})
print(json.dumps({'nativeHermes': True, 'enabled': list(enabled), 'tools': names, 'result': result, 'modelCalls': 0}, ensure_ascii=False))
os._exit(0)
`)
try {
  const child = spawn(python, ['-u', script], { windowsHide: true, cwd: source, env: { ...process.env, HERMES_HOME: home, HERMES_PROFILE: 'default', PYTHONPATH: [source, process.env.CANVAS_TEST_SITE].filter(Boolean).join(path.delimiter), PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', NO_PROXY: '127.0.0.1,localhost' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk }); child.stderr.on('data', chunk => { stderr += chunk })
  const timer = setTimeout(() => child.kill(), 60000)
  const code = await new Promise(resolve => child.once('exit', resolve)); clearTimeout(timer)
  fs.writeFileSync(path.join(output, 'probe.log'), stdout + '\n' + stderr)
  assert.equal(code, 0, stderr.slice(-3000) || stdout.slice(-3000))
  assert.equal(graph.nodes[0].title, 'Hermes 实际修改'); assert.equal(graph.nodes[0].prompt, '原文保持。')
  assert.deepEqual(graph.nodes[0].position, { x: 120, y: 80 })
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, nativeHermes: true, modelCalls: 0, graph }, null, 2))
  console.log('PASS real Hermes: native profile tool filtering, MCP discovery and edit execution; no model calls')
} finally { server.close() }
