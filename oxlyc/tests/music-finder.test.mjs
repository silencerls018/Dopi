/* global AbortSignal, Buffer */
/* global AbortController */
import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { requestMusicJson } = require('../resources/music-workbench/analysis-client')
const { loadStageSkills, selectSections } = require('../resources/music-workbench/skill-runtime')
const { findMusic, filterCandidates, trackKey, normalizePlan, validateRanking } = require('../resources/music-workbench/music-finder')
const { inspectPcm } = require('../resources/music-workbench/audio-evidence')
const credentials = { endpoint: 'https://mock.invalid', apiKey: 'secret-not-in-trace', model: 'mock', protocol: 'openai-compatible' }
const wrap = (value, extra = {}) => ({ ok: true, json: async () => ({ choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) }, ...extra }] }) })
const input = { query: '克制钢琴，不要人声', provider: 'mixkit', minDuration: 10, maxDuration: 180 }
const plan = { intent: '克制钢琴', queries: ['gentle piano', 'minimal piano'], queryNotes: ['轻柔钢琴', '极简钢琴'], exclude: [], instrumental: true }
const track = { id: 'one', title: 'Gentle Piano', duration: 60, audioUrl: 'https://audio.example/one.mp3', tags: ['piano'], provider: 'mixkit' }

describe('music request recovery and diagnostics', () => {
  it('repairs an empty final answer on the same endpoint without exposing the reasoning or key', async () => {
    const trace = []
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: '', reasoning_content: 'PRIVATE REASONING' }, finish_reason: 'length' }] }) }).mockResolvedValueOnce(wrap({ intent: 'done' }))
    expect(await requestMusicJson({ credentials, prompt: 'PRIVATE SCRIPT', stage: '需求研究', fetcher, trace })).toEqual({ intent: 'done' })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([credentials.endpoint, credentials.endpoint])
    expect(JSON.stringify(trace)).not.toMatch(/PRIVATE|secret-not-in-trace/)
    expect(JSON.parse(fetcher.mock.calls[1][1].body).max_tokens).toBeGreaterThan(JSON.parse(fetcher.mock.calls[0][1].body).max_tokens)
  })
  it('reports reasoning-only response separately and stops after two attempts', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '', reasoning_content: 'thinking' } }] }) }))
    await expect(requestMusicJson({ credentials, prompt: 'test', stage: '音乐方向', fetcher })).rejects.toThrow('只有推理过程')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('does not retry rejected credentials or expose provider bodies', async () => {
    const fetcher = vi.fn(async () => ({ ok: false, status: 401, text: async () => 'secret-response' }))
    await expect(requestMusicJson({ credentials, prompt: 'test', stage: '音乐方向', fetcher })).rejects.toThrow('API 密钥无效')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('handles providers that reject JSON response mode', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'response_format unsupported' }).mockResolvedValueOnce(wrap({ ok: true }))
    await requestMusicJson({ credentials, prompt: 'test', stage: '计划', fetcher })
    expect(JSON.parse(fetcher.mock.calls[1][1].body).response_format).toBeUndefined()
  })
  it.each(['anthropic', 'openai-responses'])('parses %s envelopes', async protocol => {
    const data = protocol === 'anthropic' ? { content: [{ type: 'text', text: '{"ok":true}' }] }
      : { output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }] }
    expect(await requestMusicJson({ credentials: { ...credentials, protocol }, prompt: 'test', stage: '计划', fetcher: async () => ({ ok: true, json: async () => data }) })).toEqual({ ok: true })
  })
})

describe('executed music workflow', () => {
  it('loads music-only adaptations with pinned source attribution', async () => {
    for (const stage of ['research', 'proposal', 'search']) {
      const skills = await loadStageSkills(stage)
      expect(skills.some(skill => skill.origin === 'upstream-adaptation' && skill.content.length > 200 && skill.revision.length === 40)).toBe(true)
      expect(skills.every(skill => skill.sha256.length === 64)).toBe(true)
    }
    expect(selectSections('### A\ncontent\n### B\nother', ['### A'])).toContain('content')
    expect(selectSections('### A\ncontent\n### B\nother', ['### A'])).not.toContain('other')
  })
  it('enforces known hard constraints, excludes rejected audio and deduplicates across queries', () => {
    const p = normalizePlan({ ...plan, exclude: ['drums'], bpmMin: 70, bpmMax: 100 }, input)
    const tracks = [track, track, { ...track, audioUrl: 'https://a/short', duration: 2 }, { ...track, audioUrl: 'https://a/fast', bpm: 130 },
      { ...track, audioUrl: 'https://a/drum', tags: ['drums'] }, { ...track, audioUrl: 'https://a/vocal', hasVocals: true }, { ...track, audioUrl: 'https://a/rejected' }]
    const result = filterCandidates(tracks, p, [trackKey(tracks.at(-1))])
    expect(result.tracks).toHaveLength(1)
    expect(result.stats).toEqual({ duplicates: 1, rejected: 1, duration: 1, bpm: 1, excludedTerms: 1, vocals: 1 })
    expect(result.tracks[0].warnings.join(' ')).toContain('BPM 未知')
  })
  it('does not accept invented candidate IDs, scores or tracks', () => {
    expect(() => validateRanking({ candidates: [{ id: 'invented', score: 99, reason: 'x', cautions: [] }] }, [])).toThrow()
  })
  it('matches Chinese local filenames and does not reject an explicit no-vocals label', () => {
    const result = filterCandidates([{ ...track, title: '克制钢琴.wav', tags: ['no vocals'], provider: 'local' }], { ...normalizePlan(plan, input), instruments: ['钢琴'], exclude: ['vocals'] })
    expect(result.tracks).toHaveLength(1)
    expect(result.tracks[0].keywordScore).toBeGreaterThan(0)
  })
  it('executes multiple queries, ranks real candidates and carries rejection into a fresh search', async () => {
    const queryLog = []
    const second = { ...track, id: 'two', audioUrl: 'https://audio.example/two.mp3', title: 'Minimal Piano' }
    const searchProvider = vi.fn(async ({ query, provider }) => { queryLog.push({ query, provider }); return [track, second] })
    const fetcher = vi.fn(async (_url, request) => {
      const prompt = JSON.parse(request.body).messages[1].content
      if (!prompt.includes('元数据匹配排序分')) return wrap(plan)
      const onlySecond = prompt.includes('exclude-never')
      const ids = [track, second].filter(item => prompt.includes(trackKey(item)))
      return wrap({ candidates: ids.map(item => ({ id: trackKey(item), score: onlySecond ? 90 : 80, suitable: true, reason: '标签匹配钢琴', cautions: ['需试听确认情绪'] })) })
    })
    const first = await findMusic({ input, credentials, searchProvider, fetcher, signal: AbortSignal.timeout(10000) })
    expect(first.tracks).toHaveLength(2)
    expect(queryLog.map(item => item.query)).toEqual(plan.queries)
    expect(first.trace.find(item => item.stage === '硬条件筛选').filtered.duplicates).toBe(2)
    const refined = await findMusic({ input: { ...input, feedback: '更慢一点' }, previous: { plan: first.plan, rejected: [trackKey(track)] }, credentials, searchProvider, fetcher, signal: AbortSignal.timeout(10000) })
    expect(refined.tracks.map(item => item.id)).toEqual(['two'])
    expect(searchProvider).toHaveBeenCalledTimes(4)
    expect(queryLog.every(item => item.provider === 'mixkit')).toBe(true)
  })
  it('stops a blocked provider without silently switching or relaxing constraints', async () => {
    const searchProvider = vi.fn(async () => { throw new Error('Pixabay 拒绝自动搜索（403）') })
    const result = await findMusic({ input: { ...input, provider: 'pixabay' }, credentials, searchProvider, fetcher: async () => wrap(plan), signal: AbortSignal.timeout(10000) })
    expect(result.tracks).toEqual([])
    expect(result.message).toContain('403')
    expect(searchProvider).toHaveBeenCalledTimes(1)
  })
  it('measures actual sample duration and an increasing energy envelope without claiming mood recognition', () => {
    const pcm = Buffer.alloc(8000 * 6 * 4)
    for (let i = 0; i < 48000; i++) pcm.writeFloatLE(Math.sin(i * 0.1) * (1 + Math.floor(i / 8000)) / 10, i * 4)
    const result = inspectPcm(pcm)
    expect(result.duration).toBe(6)
    expect(result.sections.at(-1).db).toBeGreaterThan(result.sections[0].db)
    expect(result.basis).toContain('不是情绪')
  })
})

describe('music native execution and reused plans', () => {
  it('replans when the user edits an approved direction keyword', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(wrap({ intent: '明亮弦乐', queries: ['bright strings'], exclude: [] }))
      .mockResolvedValueOnce(wrap({ candidates: [] }))
    const result = await findMusic({ input: { ...input, query: 'bright strings' }, credentials,
      direction: { search_queries: ['gentle piano'], search_constraints: { exclude: ['drums'] } },
      searchProvider: async () => [track], signal: new AbortController().signal, fetcher })
    expect(result.plan.queries).toEqual(['bright strings'])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(result.trace.some(step => step.status === 'reused')).toBe(false)
  })
  it('uses native text directly without an HTTP completion endpoint and records only timing metadata', async () => {
    const trace = [], fetcher = vi.fn()
    const runText = vi.fn(async (_prompt, options) => { options.onEvent({ type: 'content-delta', delta: 'private' }); return { text: '{"intent":"done"}' } })
    expect(await requestMusicJson({ credentials: { runText, execution: { mode: 'native' }, selection: { source: 'workbuddy' }, model: 'm' },
      prompt: 'private script', signal: new AbortController().signal, stage: '音乐方向', trace, fetcher })).toEqual({ intent: 'done' })
    expect(fetcher).not.toHaveBeenCalled(); expect(runText).toHaveBeenCalledTimes(1)
    expect(trace[0]).toMatchObject({ source: 'workbuddy', execution: 'native', status: 'completed' })
    expect(JSON.stringify(trace)).not.toContain('private')
  })
  it('reuses approved terms with explicit constraints and calls the model only to evaluate real candidates', async () => {
    const fetcher = vi.fn(async () => wrap({ candidates: [{ id: trackKey(track), score: 75, suitable: true, reason: '钢琴标签', cautions: ['需试听'] }] }))
    const result = await findMusic({ input: { ...input, query: 'gentle piano' }, credentials, direction: { search_queries: ['gentle piano'], search_constraints: { instrumental: true, exclude: ['drums'] } },
      searchProvider: async () => [track, { ...track, id: 'two', audioUrl: 'https://audio.example/two.mp3', tags: ['drums'] }],
      signal: new AbortController().signal, fetcher })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result.plan).toMatchObject({ instrumental: true, exclude: ['drums'] })
    expect(result.catalogTracks).toHaveLength(1)
    expect(result.trace.some(step => step.status === 'reused')).toBe(true)
  })
})
