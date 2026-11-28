import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import type { HermesClient } from './client'
import { HermesClientError } from './types'
import { runHermesDramaDraft } from './dramaDraftRun'

const mocks = vi.hoisted(() => ({
  home: vi.fn(), ensure: vi.fn(), sync: vi.fn(), key: vi.fn(),
}))
vi.mock('./hermesHome', () => ({ hermesProfileHome: mocks.home, ensureProfileDirs: mocks.ensure }))
vi.mock('./roleProfileSync', () => ({ ensureRoleProfileApiKey: mocks.key, syncApiRuntimeToProfile: mocks.sync }))

it('resumes a segment on its own Hermes session and isolates the next segment', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-hermes-'))
  try {
    mocks.home.mockReturnValue(root)
    const startRun = vi.fn(async (_request: unknown) => ({ runId: 'run' }))
    const history = [{ role: 'user', content: '第一段' }, { role: 'assistant', content: '未通过校核的草稿' }]
    const missing = new HermesClientError('http', 'session_not_found', 404)
    const requestDesktopApi = vi.fn().mockRejectedValueOnce(missing).mockResolvedValueOnce({ data: history }).mockRejectedValueOnce(missing)
    const client = { startRun, requestDesktopApi, streamRun: async () => ({ status: 'completed', output: '{}' }), stopRun: vi.fn() }
    const createClient = vi.fn(async (_profile: string) => client as unknown as HermesClient)
    const controller = new AbortController()
    const request = { projectId: 'project-A', root, createClient, runtime: { provider: 'custom' as const,
      model: 'local-choice', apiKey: 'fixture', baseUrl: 'https://example.invalid/v1' },
      threadId: 'drama-draft-00000000-0000-4000-8000-000000000001',
      prompt: '第一段', attachments: [], signal: controller.signal, emit: vi.fn() }
    await runHermesDramaDraft(request)
    await runHermesDramaDraft({ ...request, prompt: '修订第一段' })
    await runHermesDramaDraft({ ...request, threadId: 'drama-draft-00000000-0000-4000-8000-000000000002', prompt: '第二段' })
    const [first, retry, second] = startRun.mock.calls.map(([value]) => value as { sessionId: string })
    expect(first).toMatchObject({ model: 'local-choice', toolMode: 'disabled', conversationHistory: [] })
    expect(retry).toMatchObject({ sessionId: first.sessionId, sessionKey: first.sessionId, conversationHistory: history })
    expect(requestDesktopApi.mock.calls[1][0].path).toContain(encodeURIComponent(first.sessionId))
    expect(first.sessionId).not.toBe(second.sessionId)
    expect(createClient.mock.calls[0][0]).toMatch(/^drama-/)
    expect(parse(fs.readFileSync(path.join(root, 'config.yaml'), 'utf8'))).toMatchObject({
      toolsets: [], mcp_servers: {}, memory: { memory_enabled: false },
    })
    controller.abort()
    await expect(runHermesDramaDraft(request)).rejects.toThrow()
    expect(startRun).toHaveBeenCalledTimes(3)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
