import { afterEach, expect, it, vi } from 'vitest'
import { runWorkbenchAgent } from '../ai/workbenchAgentRunner'
import { normalizeCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { sendNativeCanvasMessage } from '../generationCanvas/agent/nativeCanvasClient'
import { miniMaxAssetWriterThread } from '../../../electron/shared/dramaSkill'
import { requestWriting } from './promptRewrite'
import { requestSkillWorkDraft } from './skillAssistant'

vi.mock('../ai/workbenchAgentRunner', () => ({ runWorkbenchAgent: vi.fn() }))
vi.mock('../generationCanvas/agent/nativeCanvasClient', () => ({ sendNativeCanvasMessage: vi.fn() }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const writingSkill = { id: 'writing-bound:' + '1'.repeat(64), name: 'print', description: '', fingerprint: '1'.repeat(64) }
const rules = { skillId: 'master', rules: '', profile: { mode: 'external' as const, source: 'print', fingerprint: writingSkill.fingerprint }, bound: writingSkill }
const writer = { vendorKey: 'deepseek', modelKey: 'deepseek-flash' }
function preview(signal = new AbortController().signal) {
  return requestWriting({ projectId: 'p', canvasId: 'board', signal, onStatus: vi.fn(),
    preferences: normalizeCanvasAssistantPreferences({ mode: 'native', agent: 'codex' }),
    writingExecution: { kind: 'hermes', model: writer } }, rules, '烫金邀请函')
}

it('delivers the complete bound entry and only requested references to a Hermes asset preview without a tool round trip', async () => {
  const entry = '字'.repeat(15999) + '🎨\n查看 refs/foil.md'
  const read = vi.fn().mockResolvedValueOnce({ path: 'SKILL.md', text: entry })
    .mockResolvedValueOnce({ path: 'refs/foil.md', text: '纸面烫金' })
  vi.stubGlobal('window', { oxlycDesktop: { dramaAssets: { readWritingSkillFile: read } } })
  const run = vi.mocked(runWorkbenchAgent).mockReset()
    .mockResolvedValueOnce({ text: '{"readSkillFile":"refs/foil.md"}' }).mockResolvedValueOnce({ text: '  斜射光下的邀请函。\n' })
  await expect(preview()).resolves.toBe('  斜射光下的邀请函。\n')
  expect(read.mock.calls).toEqual(['SKILL.md', 'refs/foil.md'].map(path => ['p', writingSkill.id, path, undefined]))
  expect(run).toHaveBeenCalledTimes(2)
  const [first, second] = run.mock.calls.map(([request]) => request)
  expect(first.sessionKey).toMatch(/^oxlyc:workbench:p:generation:canvas-assistant:drama-draft-[a-f0-9-]{36}$/u)
  for (const request of [first, second]) {
    expect(request).toMatchObject({ canvasTextApi: writer, canvasSkillId: undefined, skillName: 'print', sessionKey: first.sessionKey })
    expect(request.prompt).toContain(entry)
    expect(request.prompt).toContain('烫金邀请函')
    expect(request.prompt).not.toContain('oxlyc_load_canvas_skill')
  }
  expect(first.prompt).not.toContain('纸面烫金')
  expect(second.prompt).toContain('纸面烫金')
})

it('never sends an ungrounded asset request when the selected Skill is missing or cancelled while reading', async () => {
  const controller = new AbortController()
  const read = vi.fn().mockRejectedValueOnce(new Error('快照已变化')).mockResolvedValueOnce({ path: 'SKILL.md', text: ' ' })
    .mockImplementationOnce(() => { controller.abort(); return { path: 'SKILL.md', text: '不要提交' } })
  vi.stubGlobal('window', { oxlycDesktop: { dramaAssets: { readWritingSkillFile: read } } })
  const run = vi.mocked(runWorkbenchAgent).mockReset()
  await expect(preview()).rejects.toThrow('快照已变化')
  await expect(preview()).rejects.toThrow('SKILL.md')
  await expect(preview(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(run).not.toHaveBeenCalled()
})

it('keeps a Hermes breakdown segment on its existing reader and draft lease', async () => {
  const run = vi.mocked(runWorkbenchAgent).mockReset().mockResolvedValueOnce({ text: '成品' })
  await requestSkillWorkDraft({ projectId: 'p', canvasId: 'board', draftToken: 'lease', skillId: 'master',
    boundSkill: writingSkill, preferences: normalizeCanvasAssistantPreferences({ mode: 'hermes' }),
    prompt: '已由拆解会话提供规则', signal: new AbortController().signal, onStatus: vi.fn() })
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    prompt: '已由拆解会话提供规则', canvasSkillId: writingSkill.id, draftToken: 'lease',
  }))
})

it('routes explicit and inherited MiniMax asset writing to the project writer only', async () => {
  const send = vi.mocked(sendNativeCanvasMessage).mockClear().mockResolvedValue({ text: '成品' })
  const data = { projectId: 'a', canvasId: 'one', signal: new AbortController().signal, onStatus: vi.fn(),
    preferences: normalizeCanvasAssistantPreferences({ mode: 'native', agent: 'minimax' }) }
  const writing = { skillId: 'master', rules: '规则', profile: { mode: 'builtin' as const, source: '内置', fingerprint: 'a' } }
  const bound = { id: 'writing-bound:' + 'f'.repeat(64), name: 'writer', description: '', fingerprint: 'f' }
  await requestWriting(data, writing, '资产甲')
  await requestWriting({ ...data, canvasId: 'two', preferences: normalizeCanvasAssistantPreferences({ mode: 'hermes' }),
    writingExecution: { kind: 'native', agent: 'minimax' } }, { ...writing, bound }, '资产乙')
  await requestWriting(data, undefined, '推荐穿搭')
  await requestWriting({ ...data, writingExecution: { kind: 'native', agent: 'codex' } }, writing, '资产丙')
  const [first, next, outfit, other] = send.mock.calls.map(([request]) => request)
  expect(first).toMatchObject({ threadId: miniMaxAssetWriterThread, agent: 'minimax', canvasId: 'one', skillIds: [] })
  expect(next).toMatchObject({ threadId: first.threadId, agent: 'minimax', canvasId: 'two', skillIds: [bound.id] })
  expect(new Set([first.threadId, outfit.threadId, other.threadId]).size).toBe(3)
})

it('carries the required master skill on a leased native single-asset writing turn', async () => {
  vi.mocked(sendNativeCanvasMessage).mockResolvedValueOnce({ text: '成品' })
  await requestSkillWorkDraft({ projectId: 'project', canvasId: 'canvas', threadId: 'drama-draft-item',
    skillId: 'master', draftToken: 'lease', writingSkillName: '内置写词', preferences: normalizeCanvasAssistantPreferences({mode: 'native'}),
    prompt: '为铜灯写词', signal: new AbortController().signal, onStatus: () => {} })
  expect(sendNativeCanvasMessage).toHaveBeenLastCalledWith(expect.objectContaining({ skillIds: ['master'], draftToken: 'lease', message: '为铜灯写词' }))
})

it.each([
  ['native', 'MiniMax Code'],
  ['hermes', 'Hermes'],
] as const)('reports incoming %s content while waiting for the final draft', async (mode, name) => {
  const onStatus = vi.fn()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const stream = async ({ onContent }: { onContent?: (delta: string, text: string) => void }) => {
    onContent?.('', '')
    expect(onStatus).not.toHaveBeenCalled()
    onContent?.('甲', '甲')
    onContent?.('乙', '甲乙')
    expect(onStatus.mock.calls).toEqual([[`正在接收 ${name} 回复（已收到 1 个字符）`]])
    clock.mockReturnValue(1000)
    onContent?.('丙', '甲乙丙')
    expect(onStatus).toHaveBeenLastCalledWith(`正在接收 ${name} 回复（已收到 3 个字符）`)
    return { text: '最终提示词' }
  }
  if (mode === 'native') vi.mocked(sendNativeCanvasMessage).mockImplementationOnce(stream)
  else vi.mocked(runWorkbenchAgent).mockImplementationOnce(stream)
  const text = await requestSkillWorkDraft({
    projectId: 'project', canvasId: 'canvas', threadId: 'thread', skillId: 'skill',
    preferences: normalizeCanvasAssistantPreferences({ mode, agent: 'minimax' }),
    prompt: '请写提示词', signal: new AbortController().signal, onStatus,
  })
  expect(text).toBe('最终提示词')
})
