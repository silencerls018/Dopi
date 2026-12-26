import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { parseDocument } from 'yaml'
import { canvasAssistantConfig } from '../ai/hermes/canvasAssistantConfig'
import { execHermesPython } from '../ai/hermes/portableRuntimeProcess'
import { prepareHermesNetworkEnvironment } from '../ai/hermes/runtimeNetwork'
import { withCanvasDirectory } from '../ai/nativeCanvas/canvasDirectory'
import { createCanvasMcpClient } from '../ai/nativeCanvas/mcpClient'
import { bindProjectBotCanvas } from '../bots/projectBotCanvas'
import { beginCanvasAssistantTurn, canvasScopeToken } from './canvasAssistantScope'
import { createNamedProject } from './core'
import { createDiskGateway } from './gateway'
import { startMcpHttpServer } from './mcpHttpServer'
import { addProjectNodes } from './projectCanvasOperations'
import { ensureToken } from './security'

vi.mock('electron', () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  session: { defaultSession: {} },
}))

const python = process.env.OXLYC_TEST_MCP_PYTHON
const message = '把清晨改名为晨雾'

// All three clients use the live HTTP server and disposable disk projects, never a model.
for (const mode of ['native', 'canvas', 'bot'] as const) {
  it.skipIf(mode !== 'native' && !python)(mode + ' discovers and safely edits its own canvas', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-assistant-mcp-'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
    vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(root, 'projects'))
    vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(root, 'caps'))
    let release: (() => void) | undefined
    let server: Awaited<ReturnType<typeof startMcpHttpServer>> | undefined
    try {
      const projectId = createNamedProject('兼容性检查').id
      const other = createNamedProject('未授权项目').id
      const { ids } = await addProjectNodes(createDiskGateway(projectId), [
        { kind: 'text', title: '清晨', prompt: '原文' },
        { kind: 'image', title: '未选中', meta: { capabilityGenerationId: 'generation-fixture' } },
      ], projectId)
      const token = ensureToken()
      server = await startMcpHttpServer()
      const scope = { projectId, canvasId: 'legacy', threadId: 'check' }
      if (mode !== 'bot') release = beginCanvasAssistantTurn({
        ...scope, agent: mode === 'native' ? 'codex' : 'hermes', message, selectedNodeIds: [ids[0]],
      })
      if (mode === 'native') {
        const client = withCanvasDirectory(createCanvasMcpClient(scope, new AbortController().signal))
        const call = (name: string, args: object) => client.callTool('oxlyc_canvas_run', { name, arguments: args })
        const run = async (name: string, args: object) => {
          const result = await call(name, args)
          expect(result.isError, result.content?.[0].text).not.toBe(true)
          return JSON.parse(result.content![0].text!)
        }
        const catalog = await client.callTool('oxlyc_canvas_directory', { tool: 'oxlyc_edit_canvas' })
        expect(JSON.parse(catalog.content![0].text!).tools[0].inputSchema.properties)
          .toMatchObject({ dryRun: { type: 'boolean' }, ifRevision: { type: 'string' } })
        const read = (since?: string) => run('oxlyc_read_canvas', { context: { selectedOnly: true, include: ['version'], since } })
        const first = await read()
        expect(first).toMatchObject({ selectionSource: 'turn', totalNodes: 2,
          nodes: [{ id: ids[0], title: '清晨', selected: true, version: expect.any(String) }] })
        expect(await read(first.viewToken)).toMatchObject({ unchanged: true })
        expect(await run('oxlyc_resolve_canvas_request', {
          target: '清晨', userQuote: message, effects: ['edit'], nodeIds: [ids[0]],
        })).toMatchObject({ status: 'ready' })
        const edit = { operations: [{ type: 'update', nodeId: ids[0], title: '晨雾' }], ifRevision: first.revision }
        expect(await run('oxlyc_edit_canvas', { ...edit, dryRun: true })).toMatchObject({ status: 'preview', performed: false })
        expect(await read()).toEqual(first)
        expect(await run('oxlyc_edit_canvas', edit)).toMatchObject({ verification: 'matched' })
        expect(await call('oxlyc_edit_canvas', edit)).toMatchObject({
          isError: true, structuredContent: { code: 'revision_changed', performed: false },
        })
        const after = await read(first.viewToken)
        expect(after.revision).not.toBe(first.revision)
        expect(after).toMatchObject({
          unchanged: false,
          nodes: [{ id: ids[0], title: '晨雾', version: first.nodes[0].version }],
        })
        await expect(call('oxlyc_read_canvas', { projectId: other })).rejects.toThrow('其他项目')
        return
      }

      const home = path.join(root, mode)
      fs.mkdirSync(home)
      const doc = parseDocument('model: test\n')
      if (mode === 'bot') bindProjectBotCanvas(doc, projectId, 'owner', server.port, token)
      const config = mode === 'bot' ? String(doc) : JSON.stringify(canvasAssistantConfig({},
        'canvas_0123456789abcdef0000_v11', `http://127.0.0.1:${server.port}/mcp/canvas`,
        canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })))
      fs.writeFileSync(path.join(home, 'config.yaml'), config)
      const { stdout } = await execHermesPython(python!, [
        path.resolve('tests/fixtures/check-mcp-assistant.py'), home, other, message,
      ], {
        windowsHide: true, timeout: 45000,
        env: { ...await prepareHermesNetworkEnvironment(python!, process.env),
          HERMES_HOME: home, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', PYTHONOPTIMIZE: '0' },
      })
      expect(stdout).toContain('PASS ' + mode)
    } finally {
      release?.()
      await server?.close()
      vi.unstubAllEnvs()
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
    }
  }, 60000)
}
