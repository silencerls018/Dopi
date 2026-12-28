import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readSkillDraft, saveSkillDraft } from '../../../electron/dramaAssets/draftStore'
import { readDramaDocument } from '../../../electron/dramaAssets/libraryStore'
import type { DramaAsset, DramaLibrary } from './model'
import { applyPromptChangesToLibrary, generateAssetPromptChanges, type WritingRules } from './promptRewrite'
import { boardPromptReview, PromptReviewCheckpoint, restorePromptReview, type PromptReview } from './promptReviewCheckpoint'
import { requestSkillWorkDraft } from './skillAssistant'
import { normalizeCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { reviewedWritingProfile } from '../../../electron/shared/drama/assetPromptReview'

vi.mock('./skillAssistant', () => ({ requestSkillWorkDraft: vi.fn() }))
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-writing-preview-'))
  vi.stubGlobal('window', { oxlycDesktop: { dramaAssets: {} } })
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

const assets: DramaAsset[] = ['铜灯','钥匙','折扇'].map(name => ({
  id: name, category: 'prop', canonicalName: name, name, prompt: '', sourcePrompt: '', sourceName: name,
  subject: name, subjectId: name, variant: '', scope: '', isLead: false, archived: false,
  usages: [], dependencies: [], states: [],
}))
const library: DramaLibrary = { version: 1, title: '旧宅', scenes: [], assets }
const writing: WritingRules = { skillId: 'master', rules: '整体造型、材质和年代', profile: { mode: 'builtin', source: '内置', fingerprint: 'a'.repeat(64) } }
const initial: PromptReview = { basis: '剧本一', wanted: ['折扇','铜灯','钥匙'], selection: 'analysis:rules',
  category: 'prop', scene: '', accepted: [], changed: [], writing, started: true }
const taskId = 'b'.repeat(64)
const load = (scope: string) => readSkillDraft(root, 'project', scope)
const open = (scope: string) => new PromptReviewCheckpoint(load(scope), async (rev, next) => saveSkillDraft(root, 'project', rev, next, scope))

it('uses only the requested production assets, in overview order, regardless of older checkbox selections', () => {
  const mixed: DramaLibrary = { ...library, assets: [
    ...assets,
    { ...assets[0], id: '归档', archived: true },
    { ...assets[0], id: '陈设', propProduction: { status: 'review', reason: '', decision: 'integrated' } },
  ] }
  const ids = ['钥匙', '归档', '陈设', '钥匙', '铜灯', '不存在']
  const next = boardPromptReview(initial, mixed, ids)
  expect(next).toMatchObject({ wanted: ['钥匙', '铜灯'], started: false, writing: undefined })
  expect(boardPromptReview(initial, mixed, [])?.wanted).toEqual([])
  expect(boardPromptReview(initial, mixed)?.wanted).toEqual(initial.wanted)
  expect(boardPromptReview(initial, mixed, initial.wanted)).toEqual(initial)
})

it('keeps a pending review intact when another overview batch would overwrite it', async () => {
  const review = { ...initial, accepted: ['钥匙'], changed: [{ asset: assets[1], prompt: '长柄铜钥匙' }] }
  await open('library').write(review)
  const saved = restorePromptReview(load('library').value, initial, library).review
  expect(boardPromptReview(saved, library, ['铜灯'])).toBeNull()
  expect(boardPromptReview(saved, library, [])).toBeNull()
  expect(load('library').value).toEqual(review)
  expect(boardPromptReview(saved, library)).toEqual(review)
  expect(boardPromptReview(saved, library, ['钥匙', '折扇'])).toEqual({ ...review, wanted: ['钥匙', '折扇'] })
})

it('recovers the selected ID from a legacy bound preview and recognizes its already adopted candidate', () => {
  const profile = { mode: 'external', source: '电影', fingerprint: 'a'.repeat(64) } as const
  const bound = { name: profile.source, description: '', fingerprint: profile.fingerprint, id: 'writing-bound:' + profile.fingerprint }
  const legacy = { skillId: 'master', promptSkillId: 'local:writer', rules: '', profile, bound }
  const selected = reviewedWritingProfile(legacy)!
  expect(selected).toEqual({ ...profile, promptSkillId: 'local:writer' })
  expect(reviewedWritingProfile({ ...legacy, bound: undefined })).toEqual(profile)
  expect(reviewedWritingProfile({ ...legacy, bound: { ...bound, fingerprint: 'b'.repeat(64) } })).toEqual(profile)
  const change = { asset: assets[0], prompt: '古铜色的矮灯。' }
  const saved = { ...initial, wanted: [change.asset.id], accepted: [change.asset.id], changed: [change], writing: legacy }
  for (const receipt of [profile, selected]) {
    const adopted = applyPromptChangesToLibrary(library, [change], receipt)
    expect(restorePromptReview(saved, initial, adopted)).toMatchObject({ outdated: 0, review: { wanted: [], changed: [] } })
  }
  const other = applyPromptChangesToLibrary(library, [change], { ...profile, promptSkillId: 'local:other' })
  expect(restorePromptReview(saved, initial, other)).toMatchObject({ outdated: 1, review: { wanted: [change.asset.id] } })
})

it.each(['library', taskId])('resumes the interrupted item in order and preserves unchecked candidates in %s', async scope => {
  let review = structuredClone(initial)
  let state = open(scope)
  await state.write(review)
  const run = async (live: DramaLibrary) => {
    const ready = new Set(review.changed.map(c => c.asset.id))
    await generateAssetPromptChanges({ projectId: 'project', canvasId: 'canvas', title: live.title, signal: new AbortController().signal,
      preferences: normalizeCanvasAssistantPreferences({}), promptSkillId: '', writing: review.writing,
      assets: review.wanted.filter(id => !ready.has(id)).map(id => live.assets.find(a => a.id === id)!),
      onStatus: () => {}, onBatch: async changes => {
        review = { ...review, changed: [...review.changed, ...changes], accepted: [...review.accepted, ...changes.map(c => c.asset.id)] }
        await state.write(review)
      } })
  }
  vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce('折扇绢面，一道墨痕。').mockResolvedValueOnce('铜制矮灯，圆座。').mockRejectedValueOnce(new Error('网络中断'))
  await expect(run(library)).rejects.toThrow('网络中断')
  review = { ...review, accepted: ['铜灯'] }
  await state.write(review)
  const reopened = structuredClone(library)
  state = open(scope)
  review = restorePromptReview(load(scope).value, initial, reopened).review
  expect(review.changed.map(c => c.asset.id)).toEqual(['折扇', '铜灯'])
  expect(review.accepted).toEqual(['铜灯'])
  expect(review.changed[0].asset).toBe(reopened.assets[2])
  vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce('铁制钥匙，带环。')
  await run(reopened)
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(4)
  expect(vi.mocked(requestSkillWorkDraft).mock.calls[3][0].prompt).toContain('钥匙')
  expect(readDramaDocument(root, 'project').document).toBeNull()
  expect(load(scope === taskId ? 'library' : taskId).value).toBeNull()
  expect(readSkillDraft(root, 'project').value).toBeNull()

  // A crash after adoption and before checkpoint cleanup cannot resurrect the adopted item.
  const updated = applyPromptChangesToLibrary(reopened, [review.changed[1]], writing.profile)
  updated.assets[2] = { ...updated.assets[2], prompt: '用户改写的折扇' }
  const restored = restorePromptReview(load(scope).value, initial, updated)
  expect(restored.outdated).toBe(1)
  expect(restored.review.wanted).toEqual(['折扇','钥匙'])
  expect(restored.review.changed.map(c => c.asset.id)).toEqual(['钥匙'])
  expect(restorePromptReview(load(scope).value, { ...initial, basis: '剧本二' }, updated).review.changed).toEqual([])
})

it('orders queued writes, detects a competing window, and exposes unsaved updates on closing', async () => {
  const first = open('library'), stale = open('library')
  await Promise.all([first.write(initial), first.write({ ...initial, wanted: ['铜灯'] })])
  expect(load('library').value).toMatchObject({ wanted: ['铜灯'] })
  await expect(stale.write(null)).rejects.toThrow('另一窗口')
  await expect(stale.flush()).rejects.toThrow('另一窗口')
  expect(load('library').revision).toBe(2)
})
