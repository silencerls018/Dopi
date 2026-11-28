import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crewDelivery } from './crewDelivery'
import { numberCreativePayload } from './crewWorkPayload'
import { readState, type CrewState } from './crewDeliveryStore'
import type { Submission } from './crewDeliveryContract'
import type { CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { buildProjectReferenceCandidates, findMagicReferenceIntents, magicReferenceReplacement, replaceMagicReferenceOccurrences } from '../../src/workbench/generationCanvas/nodes/magicReferenceLinks'
import { materializeDirectorReferenceMentions } from '../../src/workbench/generationCanvas/model/directorReferenceMentions'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { projectPromptForSend } from '../../src/workbench/assets/promptMentions'

const scope = { projectId: 'name-test', sceneId: 'tent', runId: 'run-1' }
function creative(required: boolean): Submission[] {
  return [
    { role: 'director', revision: 1, payload: {
      templateVersion: 2, planVersion: 'plan', parentShotIds: ['D1'],
      contexts: [{ id: 'tent', title: '帅帐', air: '无', score: '无', ambience: '风声', positions: '青龙立于帅案前', axis: '帅案东西轴', eyelines: '青龙看向帅案',
        references: [
          { name: '城头帅帐', category: 'scene', description: '帐内后侧一张帅案。' },
          { name: '青龙', category: 'character', description: '深色衣袍。', assetRequired: required },
          { name: '朱雀', category: 'character', description: '红色衣袍。', assetRequired: required },
        ] }],
      shotBriefs: [{ id: 'D1', contextId: 'tent', summary: '青龙抬眼。' }],
    } },
    { role: 'acting', revision: 1, payload: { templateVersion: 2, planVersion: 'plan', events: [{ id: 'E1', parentShotId: 'D1', text: '青龙抬眼，朱雀静立。' }] } },
    { role: 'cinematography', revision: 1, payload: { templateVersion: 2, planVersion: 'plan', actingRevision: 1,
      shots: [{ id: 'S1', parentShotId: 'D1', eventIds: ['E1'], duration: 3, title: '青龙中景', summary: '青龙抬眼。', opening: '青龙站在帅案前，朱雀在旁。', lens: '50mm', focus: '青龙双眼', cameraPosition: '帅案南侧平视', framing: '中景', foreground: '无', midground: '青龙和朱雀', background: '帐帘', movement: '固定观察', endFraming: '青龙居中', sound: '风声持续', lighting: '侧光', lightingChange: '保持' }],
      groups: [{ id: 'G1', shotIds: ['S1'] }],
    } },
  ]
}
function art(names = ['青龙', '朱雀']): Submission {
  return { role: 'art', revision: 1, payload: {
    templateVersion: 2,
    assets: names.map((name, index) => ({ id: `art-${index}`, name, category: 'character', variant: '', view: '三视图', description: `${name}的完整服装设计。`, prompt: `${name}三视图图片提示词。` })),
  } }
}
let directory: string, canvas: CanvasSnapshot, gateway: ProjectGateway
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-reference-names-'))
  canvas = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityCanvasId: 'isolated' }
  gateway = { readDoc: vi.fn(async () => structuredClone(canvas)), apply: vi.fn(async next => { canvas = structuredClone(next) }),
    confirmPlan: vi.fn(async () => true), confirmSpend: vi.fn(async () => { throw new Error('No generation') }) }
})
afterEach(() => fs.rmSync(directory, { force: true, recursive: true }))
const send = async (submission: Submission) => await crewDelivery('submit', { ...scope, ...submission }, gateway, () => directory) as CrewState

describe('canonical names from director through art, canvas and image replacement', () => {
  it('delivers name-only prompts without art, image edges or an asset wait', async () => {
    let result!: CrewState
    for (const submission of creative(false)) result = await send(submission)
    expect(result.status).toBe('delivered')
    expect(result.issues).toEqual([])
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.edges).toEqual([])
    expect(canvas.nodes[0].prompt).toContain('- @青龙 青龙：深色衣袍。')
    expect(canvas.nodes[0].prompt).not.toContain('文字设定')
  })
  it('keeps rejected missing/misnamed art recoverable without replacing accepted assets', async () => {
    await send(creative(true)[0])
    for (const draft of [art(['青龙']), art(['青龙人物图', '朱雀'])]) {
      const result = await send(draft)
      expect(result.status).toBe('needs_fields')
      expect(result.issues.some(issue => issue.message.includes('同名资产'))).toBe(true)
      expect(readState(directory, scope).sources.art).toBeUndefined()
      expect(canvas.nodes).toEqual([])
    }
    await send(art())
    const wrong = art(['青龙三视图', '朱雀']); wrong.revision = 2
    expect((await send(wrong)).status).toBe('needs_fields')
    expect(readState(directory, scope).sources.art?.payload.assets?.[0].name).toBe('青龙')
    expect(fs.readdirSync(path.join(directory, 'submissions'))).toHaveLength(5)
  })
  it('creates exact asset titles, binds by identity, and retains one written name after replacement and sending', async () => {
    for (const submission of creative(true)) await send(submission)
    const result = await send(art())
    expect(result.status).toBe('waiting_assets')
    expect(result.issues).toEqual([])
    expect(canvas.nodes.filter(node => node.kind === 'image').map(node => node.title)).toEqual(['青龙', '朱雀'])
    const video = canvas.nodes.find(node => node.kind === 'video')!
    expect(canvas.edges.filter(edge => edge.target === video.id)).toHaveLength(2)
    for (const node of canvas.nodes.filter(node => node.kind === 'image')) {
      node.result = { type: 'image', url: `oxlyc-local://${node.meta!.crewAssetId}.png` }
    }
    const nodes = canvas.nodes as unknown as GenerationCanvasNode[]
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'isolated', currentNodes: nodes, targetNodeId: video.id, canvases: [] })
    const intents = findMagicReferenceIntents(video.prompt!, candidates)
    expect(intents.map(intent => intent.name)).toEqual(['青龙', '朱雀'])
    const linked = replaceMagicReferenceOccurrences(video.prompt!, intents.flatMap(intent => intent.occurrences.map(occurrence => ({ occurrence, marker: magicReferenceReplacement(intent, intent.candidates[0]) }))))
    const automatic = materializeDirectorReferenceMentions(video as unknown as GenerationCanvasNode, nodes, canvas.edges)
    expect(automatic.prompt).toBe(linked)
    expect(linked).toContain('] 青龙：青龙的完整服装设计。；深色衣袍。')
    expect(linked).not.toContain('青龙 青龙：')
    expect(linked).toContain('@城头帅帐 城头帅帐：')
    const projected = projectPromptForSend(linked, candidates.map(candidate => candidate.url))
    expect(projected).toContain('@image1 青龙：')
    expect(projected).toContain('@image2 朱雀：')
    const nodeIds = canvas.nodes.map(node => node.id)
    const retried = await crewDelivery('retry', scope, gateway, () => directory) as CrewState
    expect(retried.status).toBe('delivered')
    expect(canvas.nodes.map(node => node.id)).toEqual(nodeIds)
    expect(canvas.nodes.find(node => node.id === video.id)!.prompt).toBe(linked)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('uses the director-provided stable asset identity when art omits its technical ID', () => {
    const director = creative(true)[0]
    director.payload.contexts![0].references[1].assetId = 'known-hero'
    const draft = { assets: [{ name: '青龙', category: 'character', view: '三视图', description: '衣袍。', prompt: '图片。' }] }
    expect(numberCreativePayload(draft, 'art', { director }).assets![0].id).toBe('known-hero')
  })
})
