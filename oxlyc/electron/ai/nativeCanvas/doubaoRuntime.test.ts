import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runDoubaoCanvasTurn } from './doubaoRuntime'
import { nativeCanvasSessionStore } from './sessionStore'
import { beginCanvasAssistantTurn, scopedCanvasParams } from '../../capabilityCore/canvasAssistantScope'
import type { NativeCanvasTurnInput } from './runtime'
import type { runDoubaoCanvasConversation } from '../doubaoAgent/runtime'
import { CREATIVE_SKILL_LOADER_TOOL, nativeCanvasToolsHash } from './toolCatalogCompatibility'
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments'
import { bindFixtureBreakdownTurn, bindFixtureWritingTurn, entryMarker, referenceMarker, writingReadTool } from './fixtures/boundWriting'
afterEach(() => vi.unstubAllEnvs())

vi.mock('../doubaoAgent/runtime', () => ({ resolveDoubaoLocation: () => null, probeDoubao: vi.fn(), doubaoConnectionStatus: vi.fn(), runDoubaoCanvasConversation: vi.fn() }))
const directories: string[] = []
const account = crypto.createHash('sha256').update('fixture-account').digest('hex')
const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }, { name: 'oxlyc_set_node_prompt', inputSchema: { type: 'object' } }]
const connection = async () => ({ location: { executablePath: 'fixture.exe', dataDir: 'fixture' }, inventory: { account, version: 'fixture',
  models: [{ id: '快速', name: '快速', nativeId: '0', isDefault: true, protocol: { key: '0', ndt: 0, provider: '' } },
    { id: '深度', name: '深度', nativeId: '1', protocol: { key: '1', ndt: 1, provider: '' } }] } })
const json = (content: string, calls: unknown[] = []) => JSON.stringify({ content, tool_calls: calls })
function input(): NativeCanvasTurnInput {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-doubao-native-test-')); directories.push(projectRoot)
  return { projectRoot, projectId: projectRoot, canvasId: 'canvas-1', threadId: 'visible-1', agent: 'doubao', message: '整理画布', model: '快速',
    skills: [], selectedNodeIds: ['selected-node'], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) }
}
function fixture(responses: string[], id = '123456789012345') {
  const run = vi.fn<typeof runDoubaoCanvasConversation>(async (_location, _inventory, _model, _prompt, signal, _timeout, conversationId, receipt) => {
    signal.throwIfAborted()
    const result = { text: responses.shift() || json('完成'), conversationId: conversationId || id, runId: String(run.mock.calls.length) }
    receipt?.(result); return result
  })
  const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'REAL_HOST_RESULT' }] }))
  return { run, callTool, dependencies: { connection, run, createMcpClient: () => ({ listTools: async () => tools, callTool }) } }
}
afterEach(() => {
  for (const root of directories.splice(0)) if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-doubao-native-test-')) fs.rmSync(root, { recursive: true, force: true })
})

describe('Doubao isolated canvas desktop loop', () => {
  it('returns the terminal work draft after a Skill read in a script breakdown', async () => {
    const data = input()
    bindFixtureBreakdownTurn(data)
    const answer = '{"rows":[]}'
    const f = fixture([json('正在读取规则', [{ name: writingReadTool, arguments: { path: 'SKILL.md' } }]), json(answer)])
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).resolves.toEqual({ text: answer })
    expect(f.run).toHaveBeenCalledTimes(2)
  })
  it.each(['inline asset writing', 'isolated tool-free work'])('delivers the whole requested text directly for %s', async mode => {
    const data = input(), answer = '清晨的山谷\n  薄雾沿河流动。'
    if (mode === 'inline asset writing') data.threadId = 'drama-draft-' + crypto.randomUUID()
    else data.execution = { instructions: '按任务要求交付正文', beginTurn: () => () => {},
      mcpClient: { listTools: async () => [], callTool: vi.fn() } }
    const f = fixture([answer])
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).resolves.toEqual({ text: answer })
    expect(f.run.mock.calls[0][3]).not.toContain('tool_calls')
    expect(f.run).toHaveBeenCalledOnce()
    expect(f.callTool).not.toHaveBeenCalled()
  })
  it('opens the bound entry and sees the template only in the requested tool result', async () => {
    const data = input(), execution = bindFixtureWritingTurn(data)
    data.threadId = 'drama-draft-' + crypto.randomUUID()
    const read = (path: string) => json('我先读取相关参考资料。', [{ name: writingReadTool, arguments: { path } }])
    const f = fixture([read('SKILL.md'), read('references/rule.md'), json('完成')])
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).resolves.toEqual({ text: '完成' })
    const prompts = f.run.mock.calls.map(call => call[3])
    expect(prompts[0]).not.toContain(entryMarker)
    expect(prompts[0]).not.toContain(referenceMarker)
    expect(prompts[1]).toContain(entryMarker)
    expect(prompts[1]).not.toContain(referenceMarker)
    expect(prompts[2]).toContain(referenceMarker)
    execution.assertWritingEntryRead()
  })
  it('shows a wait notice for an acknowledged run and accepts its late reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const data = input(), f = fixture([])
      f.run.mockImplementationOnce(async (_location, _inventory, _model, _prompt, signal, _timeout, _id, receipt) => {
        const result = { conversationId: '123456789012345', runId: '1', text: json('完成') }
        receipt?.(result)
        await vi.advanceTimersByTimeAsync(30 * 60_000)
        expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 豆包') })
        expect(signal.aborted).toBe(false)
        return result
      })
      await expect(runDoubaoCanvasTurn(data, f.dependencies)).resolves.toEqual({ text: '完成' })
      expect(f.run).toHaveBeenCalledOnce()
    } finally { vi.useRealTimers() }
  })
  it.each(['absent', 'five-name-enum', 'stable-loader'] as const)('keeps the account-bound chat while adding attachment reads to %s after an acknowledged run', async legacy => {
    const data = input(), first = fixture([])
    const loader = { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } }
    await runDoubaoCanvasTurn(data, { ...first.dependencies, createMcpClient: () => ({
      listTools: async () => [...tools, ...(legacy === 'five-name-enum' ? [LEGACY_FIVE_CREATIVE_SKILL_TOOL] : legacy === 'stable-loader' ? [loader] : [])], callTool: first.callTool,
    }) })
    const original = nativeCanvasSessionStore(data).read()!
    const added = [...tools, loader, { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } }]
    for (let turn = 0; turn < 2; turn++) {
      const next = fixture([json('', [{ name: CREATIVE_SKILL_LOADER_TOOL, arguments: { name: 'quick-video-prompts' } },
        { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'attached-1' } }]), json('完成')])
      await runDoubaoCanvasTurn(data, { ...next.dependencies, createMcpClient: () => ({ listTools: async () => added, callTool: next.callTool }) })
      expect(next.run.mock.calls[0][6]).toBe('123456789012345')
      expect(next.run.mock.calls[0][3]).toContain(CREATIVE_SKILL_LOADER_TOOL)
      expect(next.callTool).toHaveBeenCalledTimes(2)
      expect(next.callTool).toHaveBeenCalledWith(CREATIVE_SKILL_LOADER_TOOL, { name: 'quick-video-prompts' })
      expect(next.callTool).toHaveBeenCalledWith(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'attached-1' })
      expect(next.run.mock.calls[0][3]).not.toContain('REAL_HOST_RESULT')
      expect(next.run.mock.calls[1][3]).toContain('REAL_HOST_RESULT')
      expect(nativeCanvasSessionStore(data).read()).toMatchObject({ nativeThreadId: original.nativeThreadId, toolsHash: nativeCanvasToolsHash(added, 'json') })
    }
  })

  it('preserves the stable loader hash if attachment upgrade fails before an acknowledged run', async () => {
    const data = input(), first = fixture([])
    const before = [...tools, { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } }]
    await runDoubaoCanvasTurn(data, { ...first.dependencies, createMcpClient: () => ({ listTools: async () => before, callTool: first.callTool }) })
    const original = nativeCanvasSessionStore(data).read(), next = fixture([])
    next.run.mockRejectedValueOnce(new Error('preflight failed'))
    await expect(runDoubaoCanvasTurn(data, { ...next.dependencies, createMcpClient: () => ({ listTools: async () => [...before,
      { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: {} }], callTool: next.callTool }) })).rejects.toThrow('preflight failed')
    expect(nativeCanvasSessionStore(data).read()).toEqual(original)
  })

  it.each(['other-change', 'execution-extension', 'music'] as const)('rejects all other catalog changes and extensions: %s', async variation => {
    const data = input()
    if (variation === 'music') {
      data.scope = 'music'; const blocked = fixture([])
      await expect(runDoubaoCanvasTurn(data, blocked.dependencies)).rejects.toThrow('非画布任务')
      expect(blocked.run).not.toHaveBeenCalled(); return
    }
    const first = fixture([]); await runDoubaoCanvasTurn(data, first.dependencies)
    const original = nativeCanvasSessionStore(data).read(), next = fixture([])
    const mcp = { listTools: async () => [...tools.map((tool, index) => index === 0 && variation === 'other-change'
      ? { ...tool, description: 'changed' } : tool), { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: {} }], callTool: next.callTool }
    if (variation === 'execution-extension') data.execution = { instructions: 'extension', mcpClient: mcp, beginTurn: () => () => undefined }
    await expect(runDoubaoCanvasTurn(data, { ...next.dependencies, createMcpClient: () => mcp })).rejects.toThrow('画布工具已更新')
    expect(next.run).not.toHaveBeenCalled(); expect(nativeCanvasSessionStore(data).read()).toEqual(original)
  })

  it.each(['connection', 'tools'])('stops promptly while %s is pending and ignores its late result', async phase => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal
    const f = fixture([])
    let finish!: () => void, entered!: () => void
    const started = new Promise<void>(resolve => { entered = resolve })
    const delayed = new Promise<void>(resolve => { finish = resolve })
    const dependencies = phase === 'connection' ? { ...f.dependencies, connection: async () => { entered(); await delayed; return connection() } }
      : { ...f.dependencies, createMcpClient: () => ({ listTools: async () => { entered(); await delayed; return tools }, callTool: f.callTool }) }
    const result = runDoubaoCanvasTurn(data, dependencies)
    await started; controller.abort()
    await expect(result).rejects.toThrow('已停止')
    const release = beginCanvasAssistantTurn(data); release()
    finish(); await Promise.resolve()
    expect(f.run).not.toHaveBeenCalled()
  })

  it('uses one persistent account-bound chat for real host tool receipts; resumes with the newly chosen model', async () => {
    const data = input(), f = fixture([json('先读取', [{ name: 'oxlyc_read_canvas', arguments: {} }]), json('已完成')])
    expect(await runDoubaoCanvasTurn(data, f.dependencies)).toEqual({ text: '先读取\n\n已完成' })
    expect(f.run.mock.calls[0][6]).toBeUndefined()
    expect(f.run.mock.calls[1][6]).toBe('123456789012345')
    expect(f.run.mock.calls[0][3]).not.toContain('REAL_HOST_RESULT')
    expect(f.run.mock.calls[1][3]).toContain('REAL_HOST_RESULT')
    expect(f.run.mock.calls[0][3]).toContain('selected-node')
    expect(f.run.mock.calls[0][3]).toContain('(none)')
    expect(f.run.mock.calls[0][3]).not.toContain('Hermes')
    expect(f.callTool).toHaveBeenCalledOnce()
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe(`doubao:${account}:123456789012345`)
    data.model = '深度'
    await runDoubaoCanvasTurn(data, f.dependencies)
    expect(f.run.mock.calls[2][2]).toBe('深度')
    expect(f.run.mock.calls[2][6]).toBe('123456789012345')
  })

  it('does not share conversations across canvas, visible chat, project, or account', async () => {
    const data = input(), f = fixture([])
    await runDoubaoCanvasTurn(data, f.dependencies)
    await runDoubaoCanvasTurn({ ...data, canvasId: 'canvas-2' }, f.dependencies)
    await runDoubaoCanvasTurn({ ...data, threadId: 'visible-2' }, f.dependencies)
    await runDoubaoCanvasTurn(input(), f.dependencies)
    expect(f.run.mock.calls.every(call => call[6] === undefined)).toBe(true)
    const otherAccount = async () => { const value = await connection(); value.inventory.account = 'b'.repeat(64); return value }
    await expect(runDoubaoCanvasTurn(data, { ...f.dependencies, connection: otherAccount })).rejects.toThrow('不属于当前登录账号')
    expect(f.run).toHaveBeenCalledTimes(4)
  })

  it('rejects a foreign-scope batch before executing any member and never exposes a shell tool', async () => {
    const f = fixture([json('', [{ name: 'oxlyc_read_canvas', arguments: {} }, { name: 'oxlyc_set_node_prompt', arguments: { projectId: 'other' } }])])
    await expect(runDoubaoCanvasTurn(input(), f.dependencies)).rejects.toThrow('其他项目')
    expect(f.callTool).not.toHaveBeenCalled()
    const unsupported = fixture([json('', [{ name: 'exec_command', arguments: { cmd: 'anything' } }])])
    await expect(runDoubaoCanvasTurn(input(), unsupported.dependencies)).rejects.toThrow('未提供的工具')
    expect(unsupported.callTool).not.toHaveBeenCalled()
  })

  it('releases the lease immediately on stop and does not execute late tool proposals', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal
    const f = fixture([])
    let returnReply!: (value: Awaited<ReturnType<typeof runDoubaoCanvasConversation>>) => void
    let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve })
    f.run.mockImplementation(async (...args) => {
      args[7]?.({ conversationId: '123456789012345', runId: '1' }); entered()
      return new Promise(resolve => { returnReply = resolve })
    })
    const pending = runDoubaoCanvasTurn(data, f.dependencies)
    await started; controller.abort()
    expect(() => scopedCanvasParams(data, 'canvas.read', {})).toThrow('没有执行中的请求')
    const releaseNew = beginCanvasAssistantTurn(data)
    returnReply({ text: json('', [{ name: 'oxlyc_set_node_prompt', arguments: {} }]), conversationId: '123456789012345', runId: '1' })
    await expect(pending).rejects.toThrow()
    expect(f.callTool).not.toHaveBeenCalled()
    expect(() => scopedCanvasParams(data, 'canvas.read', {})).not.toThrow()
    releaseNew()
  })

  it('keeps an unconfirmed run marker and blocks unsafe resume; confirmed cancellation clears it', async () => {
    const data = input(), f = fixture([])
    f.run.mockImplementation(async (...args) => { args[7]?.({ conversationId: '123456789012345', runId: '1' }); throw new Error('unconfirmed disconnect') })
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).rejects.toThrow('执行结果尚未确认')
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).rejects.toThrow('尚未确认结束')
    expect(f.run).toHaveBeenCalledOnce()
    const second = input(), stopped = fixture([])
    stopped.run.mockImplementationOnce(async (...args) => { args[7]?.({ conversationId: '123456789012345', runId: '1' }); throw Object.assign(new Error('stopped'), { doubaoStopped: true }) })
    await expect(runDoubaoCanvasTurn(second, stopped.dependencies)).rejects.toThrow('stopped')
    await expect(runDoubaoCanvasTurn(second, stopped.dependencies)).resolves.toMatchObject({ text: '完成' })
    expect(stopped.run.mock.calls[1][6]).toBe('123456789012345')
  })

  it('blocks silent resend when dispatch succeeds but ACK IDs are lost, while preflight failure remains retryable', async () => {
    const data = input(), f = fixture([])
    f.run.mockImplementationOnce(async (...args) => { args[7]?.({ phase: 'submitting' }); throw new Error('CDP disconnected before ACK') })
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).rejects.toThrow('执行结果尚未确认')
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).rejects.toThrow('尚未确认结束')
    expect(f.run).toHaveBeenCalledOnce()
    const retryable = input(), beforeDispatch = fixture([])
    beforeDispatch.run.mockRejectedValueOnce(new Error('account check failed before dispatch'))
    await expect(runDoubaoCanvasTurn(retryable, beforeDispatch.dependencies)).rejects.toThrow('before dispatch')
    await expect(runDoubaoCanvasTurn(retryable, beforeDispatch.dependencies)).resolves.toMatchObject({ text: '完成' })
  })

  it('clears a pending dispatch only when the bridge returns its verified completed reply', async () => {
    const data = input(), f = fixture([])
    f.run.mockImplementationOnce(async (...args) => {
      args[7]?.({ phase: 'submitting', localMessageId: '2e6472c7-7e2a-4153-abab-1c8b4b492c21' })
      const files = fs.readdirSync(path.join(data.projectRoot, '.oxlyc', 'native-canvas'))
      const pending = path.join(data.projectRoot, '.oxlyc', 'native-canvas', files[0], 'workspace', '.oxlyc-doubao-pending.json')
      expect(JSON.parse(fs.readFileSync(pending, 'utf8'))).toMatchObject({ phase: 'submitting', localMessageId: '2e6472c7-7e2a-4153-abab-1c8b4b492c21' })
      return { text: json('已取回本次回复'), conversationId: '123456789012345', runId: '1' }
    })
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).resolves.toMatchObject({ text: '已取回本次回复' })
    await expect(runDoubaoCanvasTurn(data, f.dependencies)).resolves.toMatchObject({ text: '完成' })
    expect(f.run).toHaveBeenCalledTimes(2)
  })

  it('provides only this message Skill and text references; following messages explicitly deselect it', async () => {
    const data = input(), source = path.join(data.projectRoot, 'source-skill')
    fs.mkdirSync(path.join(source, 'references'), { recursive: true })
    fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: reference-test\ndescription: Read a reference\n---\nRead references/detail.md')
    fs.writeFileSync(path.join(source, 'references', 'detail.md'), 'ONLY_REFERENCE_MARKER')
    data.skills = [{ id: 'test-skill', name: 'Reference', path: path.join(source, 'SKILL.md') }]
    const f = fixture([json('', [{ name: 'oxlyc_read_skill_resource', arguments: { path: 'references/detail.md' } }]), json('完成')])
    await runDoubaoCanvasTurn(data, f.dependencies)
    expect(f.run.mock.calls[0][3]).toContain('Read references/detail.md')
    expect(f.run.mock.calls[0][3]).not.toContain('ONLY_REFERENCE_MARKER')
    expect(f.run.mock.calls[1][3]).toContain('ONLY_REFERENCE_MARKER')
    expect(f.callTool).not.toHaveBeenCalled()
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: 'test-skill' })
    data.skills = []; await runDoubaoCanvasTurn(data, f.dependencies)
    expect(f.run.mock.calls[2][3]).toContain('(none)')
    expect(f.run.mock.calls[2][3]).not.toContain('Read references/detail.md')
    expect(f.run.mock.calls[2][3]).not.toContain('"name":"oxlyc_read_skill_resource"')
  })

  it('rejects unsupported effort/multiple skills before any connection and bounds tool loops', async () => {
    const f = fixture([json('', [{ name: 'oxlyc_read_canvas', arguments: {} }])])
    await expect(runDoubaoCanvasTurn({ ...input(), reasoningEffort: 'high' }, f.dependencies)).rejects.toThrow('思考强度')
    await expect(runDoubaoCanvasTurn({ ...input(), skills: [{ id: 'a', name: 'a', path: 'a' }, { id: 'b', name: 'b', path: 'b' }] }, f.dependencies)).rejects.toThrow('一个 Skill')
    expect(f.run).not.toHaveBeenCalled()
    await expect(runDoubaoCanvasTurn(input(), { ...f.dependencies, maxRounds: 1 })).rejects.toThrow('往返上限')
    expect(f.run).toHaveBeenCalledOnce()
  })
})
