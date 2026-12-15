import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NativeCanvasTurnInput } from './runtime'
import { readExistingNativeCanvasSession } from './sessionStore'
import { encodeZCodeModel } from './zcodeModelInventory'
import type { ZCodeProtocolInput } from './zcodeProtocol'
import { runZCodeCanvasTurn } from './zcodeRuntime'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-zcode-test-'))
  const settings = path.join(root, 'settings')
  fs.mkdirSync(settings)
  vi.stubEnv('OXLYC_SETTINGS_DIR', settings)
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

function fixture() {
  const projectRoot = path.join(root, 'project')
  fs.mkdirSync(projectRoot)
  const input: NativeCanvasTurnInput = {
    projectRoot, projectId: 'p', canvasId: 'c', threadId: 't', agent: 'zcode',
    message: '整理文字', model: encodeZCodeModel({ providerId: 'local', modelId: 'qa' }),
    signal: new AbortController().signal, skills: [], onEvent: vi.fn(), onApproval: vi.fn(async () => false),
    onPromptSubmitted: vi.fn(),
  }
  const release = vi.fn()
  const deps = {
    locate: async () => ({ desktopPath: 'ZCode.exe', command: 'node', args: [], env: {} }),
    beginTurn: () => release,
    createClient: () => ({
      listTools: async () => [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }],
      callTool: vi.fn(async () => ({ content: [] })),
    }),
  }
  return { input, deps, release }
}

async function relay(input: ZCodeProtocolInput, method: string, params?: unknown) {
  const server = input.mcpServers[0]
  const response = await fetch(server.url, {
    method: 'POST', headers: Object.fromEntries(server.headers.map(header => [header.name, header.value])),
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
  })
  expect(response.ok).toBe(true)
  return (await response.json()).result
}

it('renews scoped tools on resume, reads only the selected Skill, and keeps the native cwd outside the project', async () => {
  const { input, deps, release } = fixture()
  const turns: ZCodeProtocolInput[] = []
  const skill = path.join(root, 'skill')
  fs.mkdirSync(skill)
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: lettering\ndescription: Test skill\n---\nUse the lettering guide.')
  fs.writeFileSync(path.join(skill, 'reference.md'), 'use short titles')
  const read = 'oxlyc_read_skill_resource'
  const run = async (turn: ZCodeProtocolInput) => {
    turns.push(turn)
    await relay(turn, 'tools/list')
    await turn.beforeSend?.()
    turn.onSession('session-one')
    turn.onSubmitted()
    if (turns.length === 1) {
      expect(turn.toolNames).toContain(read)
      expect(turn.message).toContain('Use the lettering guide.')
      const result = await relay(turn, 'tools/call', { name: read, arguments: { skillId: 'lettering', relativePath: 'reference.md' } })
      expect(result.content[0].text).toContain('use short titles')
    } else {
      expect(turn.toolNames).not.toContain(read)
      expect(turn.message).not.toContain('Use the lettering guide.')
    }
    return { text: 'done' }
  }
  await runZCodeCanvasTurn({ ...input, skills: [{ id: 'lettering', name: 'Lettering', path: path.join(skill, 'SKILL.md') }] }, { ...deps, run })
  expect(input.onEvent).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: 'lettering' })
  expect(turns[0].signal.aborted).toBe(true)
  expect(turns[0].cwd.startsWith(path.join(root, 'settings') + path.sep)).toBe(true)
  expect(readExistingNativeCanvasSession(input)?.nativeThreadId).toBe('session-one')
  await runZCodeCanvasTurn(input, { ...deps, run })
  expect(turns[1]).toMatchObject({ sessionId: 'session-one', cwd: turns[0].cwd, workspaceKey: turns[0].workspaceKey })
  expect(turns[1].mcpServers[0].headers).not.toEqual(turns[0].mcpServers[0].headers)
  expect(release).toHaveBeenCalledTimes(2)
})

it('cleans up a failed setup without a prompt receipt or a phantom session', async () => {
  const { input, deps, release } = fixture()
  const run = vi.fn(async () => { throw new Error('未连接') })
  await expect(runZCodeCanvasTurn(input, { ...deps, run })).rejects.toThrow('未连接')
  expect(input.onPromptSubmitted).not.toHaveBeenCalled()
  expect(readExistingNativeCanvasSession(input)).toBeNull()
  expect(release).toHaveBeenCalledTimes(1)
})
