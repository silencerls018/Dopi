import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crewDelivery } from './crewDelivery'
import { validateSubmission, type Submission } from './crewDeliveryContract'
import { readState, type CrewState } from './crewDeliveryStore'
import type { CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { materializeDirectorReferenceMentions } from '../../src/workbench/generationCanvas/model/directorReferenceMentions'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { encodeMention } from '../../src/workbench/assets/promptMentions'

const scope = { projectId: 'bilingual-art', sceneId: 'camp', runId: 'one' }
const art = (revision = 1): Submission => ({
  role: 'art', revision, payload: { templateVersion: 2, assets: [{
    id: 'camp', name: '山林营地', category: 'scene', variant: '', view: '大全景',
    description: '林间营地，中央有燃烧的篝火。',
    prompt: '山林营地，中央有燃烧的篝火。',
    promptEn: 'A forest campsite with a burning campfire at its center.',
    modelKey: 'test-image',
  }] },
})
const crew: Submission[] = [
  { role: 'director', revision: 1, payload: {
    templateVersion: 2, planVersion: 'plan', parentShotIds: ['P1'],
    contexts: [{ id: 'C1', title: '营地', air: '清透', score: '无', ambience: '燃烧声',
      positions: '无人', axis: '篝火与营地入口连线', eyelines: '无人',
      references: [{ name: '山林营地', category: 'scene', description: '中央有篝火。', assetRequired: true }] }],
    shotBriefs: [{ id: 'P1', contextId: 'C1', summary: '营地篝火燃烧。' }],
  } },
  { role: 'acting', revision: 1, payload: {
    templateVersion: 2, planVersion: 'plan', events: [{ id: 'E1', parentShotId: 'P1', text: '无人，篝火持续燃烧。' }],
  } },
  { role: 'cinematography', revision: 1, payload: {
    templateVersion: 2, planVersion: 'plan', actingRevision: 1,
    shots: [{ id: 'S1', parentShotId: 'P1', eventIds: ['E1'], duration: 3, title: '营地全景',
      summary: '篝火燃烧。', opening: '林间营地中央篝火燃烧。',
      lens: '35mm', focus: '篝火', cameraPosition: '入口侧平视', framing: '全景',
      foreground: '入口', midground: '篝火', background: '树林', movement: '固定',
      endFraming: '营地全景', sound: '燃烧声', lighting: '篝火主光', lightingChange: '火光明暗起伏' }],
    groups: [{ id: 'G1', shotIds: ['S1'] }],
  } },
]
let directory: string, canvas: CanvasSnapshot, gateway: ProjectGateway
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-bilingual-art-'))
  canvas = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityCanvasId: 'isolated' }
  gateway = {
    readDoc: vi.fn(async () => structuredClone(canvas)),
    apply: vi.fn(async next => { canvas = structuredClone(next) }),
    confirmPlan: vi.fn(async () => true),
    confirmSpend: vi.fn(async () => { throw new Error('No generation authorized') }),
  }
})
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }))
const send = async (submission: Submission) => await crewDelivery('submit', { ...scope, ...submission }, gateway, () => directory) as CrewState
const retry = async () => await crewDelivery('retry', scope, gateway, () => directory) as CrewState

describe('bilingual art canvas delivery', () => {
  it('persists both texts, leaving the English draft outside asset references and spending', async () => {
    const submission = art()
    const delivered = await send(submission)
    const asset = submission.payload.assets![0]
    expect(canvas.nodes.map(node => [node.title, node.prompt])).toEqual([
      ['山林营地', asset.prompt],
      ['山林营地（英文版）', asset.promptEn],
    ])
    const english = canvas.nodes.find(node => node.meta?.crewPromptLanguage === 'en')!
    expect(english.meta!.assetId).toBeUndefined()
    expect(english.meta!.crewAssetId).toBeUndefined()
    expect(english.meta!.referenceTag).toBeUndefined()
    expect(english.meta!.crewTranslationOf).toBe('camp')
    expect(new Set(canvas.nodes.map(node => node.meta!.crewItemId)).size).toBe(2)
    expect(canvas.nodes.every(node => node.meta!.modelKey === 'test-image')).toBe(true)
    expect(delivered.nodeIds['asset:camp']).not.toBe(delivered.nodeIds['asset-en:camp'])
    expect(readState(directory, scope).sources.art?.payload.assets).toEqual([asset])
    const before = structuredClone(canvas)
    await retry()
    expect(canvas).toEqual(before)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })

  it('preserves a hand-edited English sibling while updating the Chinese draft', async () => {
    await send(art())
    const english = canvas.nodes.find(node => node.meta?.crewPromptLanguage === 'en')!
    const englishId = english.id
    english.prompt = 'User-edited English campfire design.'
    english.title = '用户英文稿'
    const revised = art(2)
    revised.payload.assets![0].prompt = '林间营地的篝火，石头围成火塘。'
    revised.payload.assets![0].promptEn = 'A campfire in a stone ring at the forest campsite.'
    const result = await send(revised)
    expect(canvas.nodes).toHaveLength(2)
    expect(canvas.nodes.find(node => node.id === englishId)).toMatchObject({ prompt: 'User-edited English campfire design.', title: '用户英文稿' })
    expect(canvas.nodes.find(node => node.meta?.crewItemId === 'asset:camp')?.prompt).toBe(revised.payload.assets![0].prompt)
    expect(result.issues.some(issue => issue.path === 'asset-en:camp' && issue.message.includes('手改'))).toBe(true)
    expect(readState(directory, scope).sources.art?.payload.assets![0].promptEn).toBe(revised.payload.assets![0].promptEn)
  })

  it('binds only the Chinese asset, leaving the English draft disconnected', async () => {
    for (const submission of crew) await send(submission)
    expect((await send(art())).status).toBe('waiting_assets')
    const image = canvas.nodes.find(node => node.meta?.crewItemId === 'asset:camp')!
    const english = canvas.nodes.find(node => node.meta?.crewItemId === 'asset-en:camp')!
    const video = canvas.nodes.find(node => node.kind === 'video')!
    image.result = { type: 'image', url: 'oxlyc-local://camp-zh.png' }
    const automatic = materializeDirectorReferenceMentions(
      video as unknown as GenerationCanvasNode,
      canvas.nodes as unknown as GenerationCanvasNode[], canvas.edges,
    )
    expect(automatic.prompt).toContain(encodeMention('oxlyc-local://camp-zh.png'))
    expect(automatic.prompt).not.toContain('@山林营地')
    const result = await retry()
    expect(result.status).toBe('delivered')
    expect(result.issues).toEqual([])
    const updated = canvas.nodes.find(node => node.id === video.id)!
    expect(updated.prompt).toContain(encodeMention('oxlyc-local://camp-zh.png'))
    expect(updated.prompt).toContain('山林营地：')
    expect(updated.prompt).not.toContain('英文版')
    expect(canvas.edges.filter(edge => edge.target === video.id).map(edge => edge.source)).toEqual([image.id])
    expect(canvas.edges.some(edge => edge.source === english.id || edge.target === english.id)).toBe(false)
    expect(canvas.nodes).toHaveLength(3)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })

  it('never substitutes an English result for the missing Chinese reference', async () => {
    for (const submission of crew) await send(submission)
    await send(art())
    const english = canvas.nodes.find(node => node.meta?.crewPromptLanguage === 'en')!
    english.result = { type: 'image', url: 'oxlyc-local://user-english.png' }
    const result = await retry()
    expect(result.status).toBe('waiting_assets')
    const video = canvas.nodes.find(node => node.kind === 'video')!
    expect(video.prompt).toContain('@山林营地')
    expect(video.prompt).not.toContain('user-english.png')
    expect(canvas.edges.some(edge => edge.source === english.id || edge.target === english.id)).toBe(false)
    const automatic = materializeDirectorReferenceMentions(
      video as unknown as GenerationCanvasNode,
      canvas.nodes as unknown as GenerationCanvasNode[], canvas.edges,
    )
    expect(automatic.prompt).toBe(video.prompt)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })

  it('accepts historical monolingual data but rejects an invalid supplied translation', () => {
    const legacy = art()
    delete legacy.payload.assets![0].promptEn
    expect(validateSubmission(legacy)).toEqual([])
    for (const invalid of ['', '   ', 7, null]) {
      const draft = art()
      Object.assign(draft.payload.assets![0], { promptEn: invalid })
      expect(validateSubmission(draft).some(issue => issue.path === 'payload.assets[0].promptEn')).toBe(true)
    }
  })
})
