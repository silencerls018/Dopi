import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createSearchHistory } = require('../resources/music-workbench/search-history.js')
const { createMusicPlans } = require('../resources/music-workbench/music-plans.js')
const { musicQueryNote } = require('../resources/music-workbench/src/query-notes.js')

function withHistory(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-history-'))
  try { return run(root, createSearchHistory(root)) }
  finally { fs.rmSync(root, { recursive: true, force: true }) }
}
function sample(root) {
  const track = { provider: 'chosic', title: 'Piano', audioUrl: 'https://www.chosic.com/wp-content/uploads/piano.mp3', filePath: path.join(root, 'Piano.mp3'), license: 'CC BY', fit: { score: 70 } }
  return { createdAt: '2020-01-01T00:00:00.000Z', provider: 'all', tracks: [track], downloads: new Map([[0, track]]), index: 0, sourceFilter: 'chosic',
    input: { provider: 'all', query: '安静的钢琴', minDuration: 1, maxDuration: 120, apiKey: 'SECRET', script: 'PRIVATE SCRIPT', workflowId: 'old-workflow', signal: {} },
    sources: [{ provider: 'chosic', status: 'completed' }], plan: { queries: ['calm piano'] }, trace: [], rejected: ['rejected-track'] }
}
describe('durable music search history', () => {
  it('recovers exact saved direction notes for legacy history and keeps a snapshot independent of the plan', () => withHistory((root, store) => {
    const plans = createMusicPlans(root), planId = randomUUID(), id = randomUUID()
    const query = 'warm folk female humming over plucked harp and cello'
    const note = '温暖民谣风无词女声哼唱，竖琴拨弦与大提琴衬底'
    plans.save({ id: planId, createdAt: '2026-10-25T00:00:00Z', input: { script: '原始需求' }, analysis: {
      concept_options: [1, 2, 3].map(index => ({ id: `direction_${index}`, generation_prompt: 'prompt', original_generation_prompt: 'prompt',
        search_queries: index === 1 ? [query] : ['unrelated'], search_query_notes: index === 1 ? [note] : ['无关方向'] })) } })
    store.save(id, { ...sample(root), input: { query: `  ${query.toUpperCase()}  ` } })
    const withPlans = createSearchHistory(root, { plans })
    expect(withPlans.list().entries[0].queryNote).toBe(note)
    const restored = withPlans.read(id)
    expect(restored.input.queryNote).toBe(note)
    // Simulate saving/restoring the now annotated session, then deleting the original plan.
    withPlans.save(id, { ...restored, downloads: new Map(restored.downloads) })
    plans.remove(planId)
    expect(createSearchHistory(root).read(id).input.queryNote).toBe(note)
    expect(createSearchHistory(root).list().entries[0].queryNote).toBe(note)
  }))
  it('uses the note for the matching smart query and never mislabels another query or a Chinese original', () => withHistory((root, store) => {
    const session = { ...sample(root), input: { query: 'slow cello' }, plan: {
      queries: ['calm piano', 'slow cello'], queryNotes: ['安静钢琴', '缓慢的大提琴'] } }
    expect(store.queryNote(session)).toBe('缓慢的大提琴')
    expect(store.queryNote({ ...session, input: { query: 'fast cello' } })).toBe('')
    expect(store.queryNote({ ...session, input: { query: 'slow cello', queryNote: '先前保留的原始中文' } })).toBe('先前保留的原始中文')
    expect(musicQueryNote('安静的钢琴')).toBe('')
    expect(musicQueryNote('unrecognized words')).toBe('')
  }))
  it('keeps history readable when a saved plan is corrupt and reads the plan catalog only once per list', () => withHistory((root, store) => {
    for (let i = 0; i < 3; i++) store.save(randomUUID(), { ...sample(root), input: { query: 'piano' } })
    const plans = { list: vi.fn(() => ({ entries: [{ id: 'broken' }, { id: 'valid' }] })), read: id => {
      if (id === 'broken') throw new Error('damaged plan')
      return { analysis: { concept_options: [{ search_queries: ['piano'], search_query_notes: ['原有钢琴注释'] }] } }
    } }
    const listed = createSearchHistory(root, { plans }).list()
    expect(listed.unreadable).toBe(0)
    expect(listed.entries.map(entry => entry.queryNote)).toEqual(Array(3).fill('原有钢琴注释'))
    expect(plans.list).toHaveBeenCalledTimes(1)
  }))
  it('explains legacy vocal and ambient keywords locally without pretending to be a full translation', () => {
    const query = 'sparse wordless female vocal lullaby with soft piano drone'
    expect(musicQueryNote(query)).toBe('关键词注解：稀疏 · 无词 · 女声 · 摇篮曲 · 柔和 · 钢琴 · 持续音')
    expect(musicQueryNote(query, '保留的完整中文注释')).toBe('保留的完整中文注释')
  })
  it('retains the previous complete record when replacing a file fails', () => withHistory((root, store) => {
    const id = randomUUID(), session = sample(root)
    store.save(id, session)
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('EPERM') })
    try { expect(() => store.save(id, { ...session, input: { query: 'new value' } })).toThrow('EPERM') }
    finally { rename.mockRestore() }
    expect(store.read(id).input.query).toBe('安静的钢琴')
    expect(fs.readdirSync(path.join(root, 'search-history'))).toEqual([`${id}.json`])
  }))
  it('restores results, cached paths, source filter and selection without persisting credentials or stale workflow handles', () => withHistory((root, store) => {
    const id = randomUUID(), session = sample(root)
    store.save(id, session); store.activate(id)
    const reopened = createSearchHistory(root)
    expect(reopened.list()).toMatchObject({ activeId: id, entries: [{ total: 1, downloaded: 1, query: '安静的钢琴' }] })
    const record = reopened.read(id)
    expect(record).toMatchObject({ index: 0, sourceFilter: 'chosic', downloads: [[0, { filePath: session.tracks[0].filePath }]], rejected: ['rejected-track'] })
    expect(JSON.stringify(record)).not.toMatch(/SECRET|PRIVATE SCRIPT|old-workflow|signal/)
    expect(fs.readdirSync(path.join(root, 'search-history')).some(name => name.endsWith('.tmp'))).toBe(false)
  }))
  it('keeps old batches beyond the former 20-session limit and isolates corrupt records', () => withHistory((root, store) => {
    const ids = Array.from({ length: 25 }, () => randomUUID())
    ids.forEach(id => store.save(id, sample(root)))
    fs.writeFileSync(path.join(root, 'search-history', `${ids[5]}.json`), '{broken')
    expect(createSearchHistory(root).list()).toMatchObject({ unreadable: 1, entries: expect.any(Array) })
    expect(store.list().entries).toHaveLength(24)
    expect(store.read(ids[0]).createdAt).toBe('2020-01-01T00:00:00.000Z')
    expect(fs.readFileSync(path.join(root, 'search-history', `${ids[5]}.json`), 'utf8')).toBe('{broken')
  }))
  it('deletes only the requested batch and refuses late writes that would resurrect it', () => withHistory((root, store) => {
    const id = randomUUID(), other = randomUUID(), session = sample(root)
    fs.writeFileSync(session.tracks[0].filePath, 'shared downloaded music')
    store.save(id, session); store.save(other, session); store.activate(id)
    store.remove(id)
    expect(store.save(id, session)).toBe(false)
    expect(store.activate(id)).toBe(false)
    expect(createSearchHistory(root).list()).toMatchObject({ activeId: '', entries: [{ id: other }] })
    expect(fs.readFileSync(session.tracks[0].filePath, 'utf8')).toBe('shared downloaded music')
    expect(() => store.remove('../outside')).toThrow('无效')
  }))
})
