import { afterEach, expect, it, vi } from 'vitest'
import { runWorkbenchAgent } from '../ai/workbenchAgentRunner'
import { normalizeCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { sendNativeCanvasMessage } from '../generationCanvas/agent/nativeCanvasClient'
import { requestSkillWorkDraft } from './skillAssistant'

vi.mock('../ai/workbenchAgentRunner', () => ({ runWorkbenchAgent: vi.fn() }))
vi.mock('../generationCanvas/agent/nativeCanvasClient', () => ({ sendNativeCanvasMessage: vi.fn() }))

afterEach(() => vi.restoreAllMocks())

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
