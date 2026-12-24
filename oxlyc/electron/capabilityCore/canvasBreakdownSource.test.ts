import { beforeEach, expect, it, vi } from 'vitest'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import type { BreakdownSource } from './canvasBreakdownRequest'
import { canvasBreakdownSource, isBreakdownSourceReply } from './canvasBreakdownSource'
import { CanvasDramaPublication } from './canvasDramaPublication'
import { invokeProjectDrama } from './dramaProjectBridge'

const first = { title: '冬日.docx', attachmentId: 'a' }
const second = { title: '雨夜.txt', attachmentId: 'b' }
const script = 'SC01 站台 夜 内\n乙：改用雨夜.txt'
const current: BreakdownSource[] = []
const prior: BreakdownSource[] = []
let publication: CanvasDramaPublication
const assertActive = vi.fn()
const analyze = vi.fn(async (_root: string, _id: string, args: Record<string, unknown>, _canvas: boolean,
  source?: unknown, turn?: { assertActive: () => void; command?: string }) => {
  expect(turn?.assertActive).toBe(assertActive)
  expect(turn?.command).toBe(publication.request?.scopeCommand ?? publication.request?.command)
  return { status: 'collecting', args, source }
})
vi.mock('./canvasAssistantScope', () => ({
  captureCanvasBreakdown: () => ({ publication, assertActive }),
  listCanvasScriptAttachments: (_params: unknown, scope: string) => scope === 'current' ? current : prior,
}))
vi.mock('../projects/repository', () => ({ projectDirById: () => 'mock-root' }))
vi.mock('../dramaAssets/projectAnalysis', () => ({
  runProjectDramaAnalysis: (...args: Parameters<typeof analyze>) => analyze(...args),
}))
vi.mock('./canvasAttachmentReader', () => ({
  readCanvasAnalysisAttachment: (params: Record<string, unknown>) => {
    const file = [...current, ...prior].find(item => item.attachmentId === params.attachmentId)
    if (!file) throw new Error('附件未授权')
    return file
  },
}))

const start = (params = {}) => invokeProjectDrama('p', DRAMA_ANALYSIS_METHOD, {
  expectedCanvasId: 'canvas', action: 'start', ...params,
}, true)
const anotherNode = { sourceCanvasId: 'other', sourceNodeId: 'wrong' }

beforeEach(() => {
  publication = CanvasDramaPublication.begin('拆资产')
  current.length = 0
  prior.length = 0
  vi.clearAllMocks()
})

it('binds pasted text or the single current upload even if the tool suggests a different node or historical attachment', async () => {
  prior.push(first)
  publication = CanvasDramaPublication.begin('拆资产\n' + script)
  for (const params of [anotherNode, { attachmentId: first.attachmentId }]) {
    expect(await start(params)).toMatchObject({ source: { title: '聊天剧本', script }, args: { attachmentId: 'chat-script' } })
  }
  current.push(second)
  publication = CanvasDramaPublication.begin('拆资产')
  expect(await start(anotherNode)).toMatchObject({ source: second })
  expect(await start({ attachmentId: first.attachmentId })).toMatchObject({ source: second })
})

it('asks once about mixed sources, then uses the user choice even across changing historical handles', async () => {
  current.push(first, second)
  publication = CanvasDramaPublication.begin('拆资产\n' + script)
  const sources = [first, second, { attachmentId: 'chat-script', title: '聊天剧本' }]
  for (const params of [{ attachmentId: first.attachmentId }, anotherNode, {}]) {
    expect(await start(params)).toMatchObject({ status: 'source_required', sources })
  }
  expect(analyze).not.toHaveBeenCalled()
  const pending = publication.followup('拆资产')
  current.length = 0
  prior.push({ ...second, attachmentId: 'new-b' }, { ...first, attachmentId: 'new-a' })
  for (const answer of ['第二份', '用第 2 份', '雨夜.txt', '关于“这次拆哪一份剧本？”：选《雨夜.txt》']) {
    publication = CanvasDramaPublication.begin(answer, pending)
    expect(await start({ attachmentId: 'new-a' })).toMatchObject({ source: prior[0], args: { mode: 'analysis' } })
  }
  publication = CanvasDramaPublication.begin('粘贴的剧本', pending)
  expect(await start(anotherNode)).toMatchObject({ source: { script } })
})

it('respects an explicitly bound node and a previously listed node, ignoring tool overrides', async () => {
  current.push(first)
  publication = new CanvasDramaPublication({ command: '拆资产', sourceNodeId: 'script' })
  expect(await start(anotherNode)).toMatchObject({ args: { sourceCanvasId: 'canvas', sourceNodeId: 'script' } })
  const source = { title: '雨夜', sourceCanvasId: 'selected', sourceNodeId: 'user-node' }
  publication = CanvasDramaPublication.begin('雨夜', { sources: [source], scopeCommand: '拆第二集的资产' })
  expect(publication.request?.scopeCommand).toBe('拆第二集的资产')
  expect(await start({ attachmentId: 'a' })).toMatchObject({ args: { sourceCanvasId: 'selected', sourceNodeId: 'user-node' } })
})

it('honors explicit filenames and ordinals but never looks in the script dialogue', () => {
  const documents = [first, second]
  const pick = (command: string) => canvasBreakdownSource({ command, script }, documents, [])
  expect(pick('用冬日.docx拆资产')).toEqual(first)
  expect(pick('用第二份拆资产')).toEqual(second)
  expect(pick('用粘贴的剧本拆资产')).toMatchObject({ attachmentId: 'chat-script' })
  expect(pick('拆资产')).toMatchObject({ status: 'source_required' })
  expect(pick('拆资产，用第四份')).toMatchObject({ status: 'source_required' })
  expect(pick('拆资产，用第二版雨夜.txt')).toMatchObject({ status: 'source_required' })
  expect(pick('拆资产，用雨夜.txt.bak')).toMatchObject({ status: 'source_required' })
  expect(pick('拆资产，用冬日.docx、雨夜.txt')).toMatchObject({ status: 'source_required' })
  expect(isBreakdownSourceReply('先别拆第二份', documents)).toBe(false)
  expect(isBreakdownSourceReply('第 3 份', documents)).toBe(false)
})

it('does not guess when the earlier file is missing or a renewed title matches multiple documents', () => {
  const request = { command: '第二份', sources: [first, second] }
  const copies = ['old-a', 'old-b'].map(attachmentId => ({ title: second.title, attachmentId }))
  expect(() => canvasBreakdownSource(request, [], [first])).toThrow('无法唯一定位')
  expect(() => canvasBreakdownSource(request, [], copies)).toThrow('无法唯一定位')
  expect(canvasBreakdownSource(request, [], [second, ...copies])).toEqual(second)
})
