import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import type { HermesClient } from './client'
import { HermesClientError } from './types'
import { withBreakdownResources } from '../../../src/workbench/dramaAssets/breakdownResourceReader'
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

it('returns a reference request as text and completes the same segment when Hermes history is unavailable', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-hermes-reference-'))
  try {
    mocks.home.mockReturnValue(root)
    const file = 'references/02-data-schema.md', reference = 'schema-confirmed-726'
    const action = JSON.stringify({ readBreakdownResource: file })
    const final = JSON.stringify({ assets: [reference] })
    const requests: Array<{ sessionId: string; input: string; instructions: string; conversationHistory: unknown[] }> = []
    const client = {
      startRun: vi.fn(async (request: (typeof requests)[number]) => { requests.push(request); return { runId: 'run' } }),
      requestDesktopApi: vi.fn(async () => { throw new HermesClientError('http', 'session_not_found', 404) }),
      streamRun: vi.fn(async () => ({ status: 'completed', output: requests.length === 1 ? action : final })),
      stopRun: vi.fn(),
    }
    const task = '整理本场南站的人物清单'
    const intermediate: string[] = []
    const result = await withBreakdownResources({ task, resources: { [file]: reference }, hasHistory: false, send: async prompt => {
      const reply = await runHermesDramaDraft({ projectId: 'p1', root, threadId: 'drama-draft-first',
        runtime: { provider: 'custom', model: 'fixture', apiKey: 'test', baseUrl: 'https://example.invalid/v1' },
        prompt, signal: new AbortController().signal, attachments: [], emit: vi.fn(), createClient: () => client as unknown as HermesClient })
      intermediate.push(reply.text)
      return reply.text
    } })
    expect(intermediate).toEqual([action, final])
    expect(result).toBe(final)
    expect(requests[0].instructions).toContain('readBreakdownResource')
    expect(requests[0].input).not.toContain(reference)
    expect(requests[1].input).toContain(task)
    expect(requests[1].input).toContain(reference)
    expect(requests[1].sessionId).toBe(requests[0].sessionId)
    expect(requests[1].conversationHistory).toEqual([])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
