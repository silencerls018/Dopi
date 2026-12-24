import { describe, expect, it } from 'vitest'
import { buildOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { demoteDramaAsset, removeDramaMedia } from './demoteDramaAsset'
import { recoverDramaGeneration, selectDramaImage, type DramaGenerationRecord } from './generation'
import type { LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'

const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [], assets: {
  人物资产: [], 场景资产: [['候车室', '', '夜景']], 道具资产: [['挂钟', '', '钟表']],
} })
const [scene, prop] = library.assets.map(asset => asset.id)
const image = (mediaKey: string, projectId = 'p') => ({
  projectId, mediaKey, url: buildOxlycLocalAssetUrl(projectId, mediaKey), name: '夜景',
})
const a = image('.oxlyc/drama-media/远空.png'), b = image('素材/远空.png'), c = image('分镜/远空.png')
const fixture = (record: DramaGenerationRecord): LibraryDocument => ({
  version: 1, layout: {}, appliedAnalysisTasks: ['split'], library,
  generation: { [scene]: record, [prop]: { status: 'ready', selected: a, history: [a] } },
})

describe('returning the current final to candidates', () => {
  it('keeps history by exact project image, preserves source data and clears the pending choice on this card only', () => {
    const doc = fixture({ status: 'ready', selected: a, provisional: b, history: [c, a, a],
      editedPrompts: { [a.mediaKey]: { prompt: '备用' } }, turnaroundSources: { [a.mediaKey]: c.mediaKey } })
    doc.candidateReviewChoices = { [scene]: { key: b.mediaKey, previous: a.mediaKey }, [prop]: { key: a.mediaKey } }
    const original = structuredClone(doc)
    const next = demoteDramaAsset(doc, 'p', scene, a.url + '?preview=1')
    expect(next.generation[scene]).toEqual({ ...doc.generation[scene], selected: undefined, provisional: undefined,
      finalDemoted: true, history: [b, c, a], status: 'review' })
    expect(next.generation[prop]).toBe(doc.generation[prop])
    expect(next.candidateReviewChoices).toEqual({ [prop]: { key: a.mediaKey } })
    expect(doc).toEqual(original)
    expect(demoteDramaAsset(next, 'p', scene, a.url)).toBe(next)
  })

  it('preserves a legacy standalone final and keeps it selectable by numbered name without automatic rebinding', () => {
    const doc = fixture({ status: 'ready', selected: a, history: [] })
    const pending = demoteDramaAsset(doc, 'p', scene, a.url)
    const rows = dramaVideoAssetDirectory(pending, 'p')
    expect(rows.find(row => row.id === scene)).toMatchObject({ finalDemoted: true, fromBreakdown: true })
    expect(rows.find(row => row.id === scene)?.imageUrl).toBeUndefined()
    const candidate = rows.find(row => row.sourceAssetId === scene)
    expect(candidate).toMatchObject({ imageUrl: a.url, name: '候车室-1', aliases: [] })
    expect(candidate?.finalDemoted).toBeUndefined()
    const record = selectDramaImage(pending.generation[scene], b)
    expect(record.history).toEqual([b, a])
    expect(record.finalDemoted).toBeUndefined()
    expect(dramaVideoAssetDirectory(fixture(record), 'p')[0]).toMatchObject({ finalImageUrl: b.url, imageUrl: b.url })
    expect(selectDramaImage(doc.generation[scene], b).history).toEqual([b, a])
    expect(dramaVideoAssetDirectory(fixture({ status: 'review', history: [a] }), 'p')[0].imageUrl).toBe(a.url)
  })

  it('does nothing after a switch, for foreign images or when the candidate alone was targeted', () => {
    const doc = fixture({ status: 'ready', selected: b, history: [a, b] })
    for (const url of [a.url, image(b.mediaKey, 'foreign').url, '']) {
      expect(demoteDramaAsset(doc, 'p', scene, url)).toBe(doc)
    }
    expect(demoteDramaAsset(doc, 'other', scene, b.url)).toBe(doc)
    expect(demoteDramaAsset(doc, 'p', 'missing', b.url)).toBe(doc)
  })

  it.each(['running', 'recoverable'] as const)('preserves %s receipts and only adds the returned result as a candidate', async status => {
    const doc = fixture({ status, history: [], selected: a, pendingUrl: 'https://example.test/image', runId: 'paid' })
    const { generation } = demoteDramaAsset(doc, 'p', scene, a.url)
    expect(generation[scene]).toMatchObject({ status, pendingUrl: 'https://example.test/image', history: [a], runId: 'paid' })
    await recoverDramaGeneration({ projectId: 'p', assetId: scene, assets: library.assets, readRecords: () => generation,
      onUpdate: async (id, record) => { generation[id] = record }, bindImage: async () => b })
    expect(generation[scene]).toMatchObject({ status: 'review', finalDemoted: true, history: [b, a] })
    expect(generation[scene].selected).toBeUndefined()
  })
})

describe('confirmed deletion of project media', () => {
  it('preserves other deliveries and query receipts while dropping a local pending file', () => {
    const remote = 'https://example.test/a.png'
    const query = { vendor: 'test', modelKey: 'demo', taskId: 'saved', taskKind: 'image_edit' as const }
    const doc = fixture({ status: 'recoverable', history: [], pendingUrl: a.url, pendingUrls: [a.url, remote], query,
      variantRuns: [{ runId: 'a', status: 'recoverable', pendingUrl: a.url, query },
        { runId: 'b', status: 'recoverable', pendingUrl: a.url }] })
    const record = removeDramaMedia(doc, 'p', [a.url]).generation[scene]
    expect(record).toMatchObject({ status: 'recoverable', query, pendingUrl: remote, pendingUrls: [remote] })
    expect(record.variantRuns?.[0]).toMatchObject({ pendingUrl: undefined, status: 'recoverable', query })
    expect(record.variantRuns?.[1]).toMatchObject({ pendingUrl: undefined, status: 'failed' })
  })

  it('clears multiple cards and references by local path and keeps unrelated files with the same name', () => {
    const writing = { prompt: '夜景', profile: { mode: 'builtin' as const, source: 'test', fingerprint: '' } }
    const source = (mediaKey: string) => ({ sourceId: scene, sourceName: '候车室', mediaKey })
    const doc = fixture({ status: 'ready', history: [a, b, c], selected: a, externalReferences: { base: a, keep: b },
      sourcesByImage: { [a.mediaKey]: [], [b.mediaKey]: [source(a.mediaKey), source(c.mediaKey)] },
      writingByImage: { [a.mediaKey]: writing, [b.mediaKey]: writing }, editedPrompts: { [a.mediaKey]: writing },
      turnaroundSources: { [a.mediaKey]: b.mediaKey, [c.mediaKey]: a.mediaKey } })
    doc.generation[prop] = { status: 'recoverable', provisional: a, history: [a, c], runSources: [source(a.mediaKey), source(c.mediaKey)],
      runReferences: [a.url, c.url], runTurnaroundSource: a.mediaKey, runId: 'paid', pendingUrl: 'https://example.test/receipt' }
    doc.candidateReviewChoices = { [scene]: { key: b.mediaKey, previous: a.mediaKey }, [prop]: { key: a.mediaKey } }
    const before = structuredClone(doc)
    const next = removeDramaMedia(doc, 'p', [a.url + '?v=2', a.url])
    expect(next.generation[scene]).toMatchObject({ status: 'review', finalDemoted: true, history: [b, c],
      externalReferences: { keep: b }, sourcesByImage: { [b.mediaKey]: [source(c.mediaKey)] } })
    expect(next.generation[scene].selected).toBeUndefined()
    expect(next.generation[scene].writingByImage).toEqual({ [b.mediaKey]: writing })
    expect(next.generation[scene].editedPrompts).toEqual({})
    expect(next.generation[scene].turnaroundSources).toEqual({})
    expect(next.generation[prop]).toMatchObject({ status: 'recoverable', history: [c], runId: 'paid',
      runSources: [source(c.mediaKey)], runReferences: [c.url], pendingUrl: 'https://example.test/receipt' })
    expect(next.generation[prop].provisional).toBeUndefined()
    expect(next.candidateReviewChoices).toEqual({})
    expect(JSON.stringify(next)).not.toContain(a.mediaKey)
    expect(doc).toEqual(before)
    expect(removeDramaMedia(next, 'p', [a.url])).toBe(next)
  })

  it('ignores cross-project and unrelated paths, discards obsolete input choices without losing unrelated saved tasks', () => {
    const foreign = image(a.mediaKey, 'other')
    const doc = fixture({ status: 'ready', history: [foreign, b], selected: b })
    const overrides = { [scene]: { image: a, sourceId: null, sourceName: '底图' } }
    doc.generationBatches = { batch: { id: 'batch', remaining: [scene, prop], total: 2, writing: {}, settings: { referenceOverrides: overrides } } }
    doc.pendingImageWriting = { id: 'preview', context: { initialIds: [scene], ids: [scene], referenceOverrides: overrides,
      target: { modelKey: 'model', label: 'Label', parameters: {} }, selection: '', pause: false, writesPrompts: false, force: true } }
    for (const urls of [[foreign.url], ['https://example.test/远空.png'], [c.url], []]) {
      expect(removeDramaMedia(doc, 'p', urls)).toBe(doc)
    }
    const next = removeDramaMedia(doc, 'p', [a.url])
    expect(next.generation[scene]).toBe(doc.generation[scene])
    expect(next.generation[prop]).toMatchObject({ status: 'idle', history: [] })
    expect(next.pendingImageWriting?.context.referenceOverrides).toEqual({})
    const other = { id: 'other', context: { ...doc.pendingImageWriting.context, referenceOverrides: undefined, initialIds: [prop], ids: [prop] } }
    const multi = removeDramaMedia({ ...doc, pendingImageWriting: other, additionalImageWritings: [doc.pendingImageWriting] }, 'p', [a.url])
    expect(multi.pendingImageWriting).toBe(other)
    expect(multi.additionalImageWritings).toEqual([next.pendingImageWriting])
    const removedVersion = { id: 'removed', context: { ...other.context,
      versionPrompt: { assetId: prop, mediaKey: a.mediaKey, prompt: '旧图' } } }
    const remaining = removeDramaMedia({ ...doc, pendingImageWriting: removedVersion, additionalImageWritings: [other] }, 'p', [a.url])
    expect(remaining.pendingImageWriting).toBe(other)
    expect(remaining.additionalImageWritings).toBeUndefined()
    expect(next.generationBatches?.batch.remaining).toEqual([prop])
    expect(next.generationBatches?.batch.settings.referenceOverrides).toEqual({})
  })
})
