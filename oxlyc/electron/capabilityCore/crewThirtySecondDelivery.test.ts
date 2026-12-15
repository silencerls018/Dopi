import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crewDelivery } from './crewDelivery'
import { composeCrewPrompts, type CrewSources } from './crewPromptComposer'
import { validateSubmission, type SceneContext, type Submission } from './crewDeliveryContract'
import { readState, type CrewState } from './crewDeliveryStore'
import type { CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'

const context: SceneContext = { id: 'room', title: '室内对话', air: '清透', activity: '窗帘静止', foreground: '桌角', ambience: '雨声', positions: '甲在桌后，乙在门边', axis: '门到桌的轴线，机位西侧', eyelines: '甲乙相向', references: [{ category: 'scene', description: '雨夜房间' }] }
function sources(durations = [10, 10, 10, 10, 10, 10, 10], groups = [[0, 1], [2, 3], [4, 5, 6]]): CrewSources {
  return {
    director: { role: 'director', revision: 1, payload: { planVersion: 'plan1', parentShotIds: durations.map((_, i) => `D${i}`), contexts: [structuredClone(context)], shotBriefs: durations.map((_, i) => ({ id: `D${i}`, contextId: 'room', summary: `分镜事实${i}。` })) } },
    acting: { role: 'acting', revision: 1, payload: { planVersion: 'plan1', events: durations.map((_, i) => ({ id: `E${i}`, parentShotId: `D${i}`, text: `人物说：“第${i}句不能删。”` })) } },
    cinematography: { role: 'cinematography', revision: 1, payload: { planVersion: 'plan1', actingRevision: 1,
      shots: durations.map((duration, i) => ({ id: `S${i}`, parentShotId: `D${i}`, eventIds: [`E${i}`], duration, lens: '50mm，焦点在眼睛', framing: '近景', foreground: '桌角', midground: '甲', background: '门', movement: '轻微手持', endFraming: '落在甲面部', sound: '对白与雨声', lighting: '窗外侧光', lightingChange: '稳定' })),
      groups: groups.map((indexes, i) => ({ id: `video-${i}`, shotIds: indexes.map(n => `S${n}`) })),
    } },
  }
}
const scope = { projectId: 'project', sceneId: 'scene', runId: 'run' }
let dir: string
let snapshot: CanvasSnapshot
let gateway: ProjectGateway
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-30s-'))
  snapshot = { nodes: [], edges: [], capabilityCanvasId: 'canvas' }
  gateway = { readDoc: vi.fn(async () => structuredClone(snapshot)), apply: vi.fn(async next => { snapshot = structuredClone(next) }), confirmPlan: vi.fn(async () => true), confirmSpend: vi.fn(async () => { throw new Error('No model calls') }) }
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))
const send = async (s: Submission) => await crewDelivery('submit', { ...scope, ...s }, gateway, () => dir) as CrewState

describe('photography finishes 30-second delivery without director callback', () => {
  it('publishes a complete 70-second scene as 20/20/30 with one director submission and no model spending', async () => {
    const all = sources()
    for (const s of Object.values(all)) expect(validateSubmission(s)).toEqual([])
    await send(all.director!)
    await send(all.acting!)
    const state = await send(all.cinematography!)
    expect(state.status).toBe('delivered')
    expect(state.issues).toEqual([])
    expect(state.units.map(u => u.duration)).toEqual([20, 20, 30])
    expect(snapshot.nodes.map(n => n.meta?.duration)).toEqual([20, 20, 30])
    expect(state.sources.director?.revision).toBe(1)
    expect(state.sources.director?.payload.units).toBeUndefined()
    expect(fs.readdirSync(path.join(dir, 'submissions'))).toHaveLength(3)
    expect(state.units[0].prompt).toContain('分镜事实0。')
    expect(state.units[0].prompt).not.toContain('分镜事实2。')
    expect(state.units[1].prompt).not.toContain('分镜事实0。')
    expect(state.units[2].prompt).toContain('20s–30s（10秒）')
    for (const unit of state.units) expect(unit.prompt).toContain('0s–10s（10秒）')
    for (let i = 0; i < 7; i++) expect(state.units.map(u => u.prompt).join('\n').split(`第${i}句不能删。`)).toHaveLength(2)
    const ids = snapshot.nodes.map(n => n.id)
    await crewDelivery('retry', scope, gateway, () => dir)
    expect(snapshot.nodes.map(n => n.id)).toEqual(ids)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('retains a user duration through retry and reports its difference from the script', async () => {
    const all = sources([8], [[0]])
    for (const submission of Object.values(all)) await send(submission)
    const video = snapshot.nodes[0]
    expect(video.meta).toMatchObject({ duration: 8, crewAuthoredDuration: 8 })
    video.meta!.duration = 5
    video.meta!.modelKey = 'my-model'
    const result = await crewDelivery('retry', scope, gateway, () => dir) as CrewState
    expect(snapshot.nodes[0].meta).toMatchObject({ duration: 5, crewAuthoredDuration: 8, modelKey: 'my-model' })
    expect(result.issues).toContainEqual(expect.objectContaining({ path: 'units.video-0.duration' }))
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('keeps small photographic shots inside three full generation units', () => {
    const all = sources([7, 7, 10, 8, 8, 10, 10, 10], [[0, 1, 2], [3, 4, 5], [6, 7]])
    const built = composeCrewPrompts(all)
    expect(built.units.map(u => u.duration)).toEqual([24, 26, 20])
    expect(built.units.flatMap(u => u.issues)).toEqual([])
  })
  it.each([[40], [16, 15]])('retains overlong work %j but creates no overlong video', async (...args) => {
    const durations = args as number[]
    const all = sources(durations, [durations.map((_, i) => i)])
    for (const s of Object.values(all)) await send(s)
    const state = readState(dir, scope)
    expect(state.units[0].duration).toBe(durations.reduce((sum, n) => sum + n, 0))
    expect(state.issues.some(i => i.message.includes('最多30秒'))).toBe(true)
    expect(state.sources.cinematography?.payload.shots).toHaveLength(durations.length)
    expect(snapshot.nodes).toHaveLength(0)
  })
  it('requires a concrete reason when adjacent same-context groups fit in one request', () => {
    const all = sources([7, 10], [[0], [1]])
    expect(composeCrewPrompts(all).units[1].issues.some(i => i.path.endsWith('splitReason'))).toBe(true)
    all.cinematography!.payload.groups![1].splitReason = '前段完整动作收束，后段以独立停顿开启。'
    expect(composeCrewPrompts(all).units.flatMap(u => u.issues)).toEqual([])
  })
  it('allows a real short scene without padding and refuses to mix different scene contexts', () => {
    const all = sources([7, 10], [[0], [1]])
    all.director!.payload.contexts!.push({ ...context, id: 'street', title: '街头', positions: '乙在街边' })
    all.director!.payload.shotBriefs![1].contextId = 'street'
    expect(composeCrewPrompts(all).units.flatMap(u => u.issues)).toEqual([])
    all.cinematography!.payload.groups = [{ id: 'mixed', shotIds: ['S0', 'S1'] }]
    expect(composeCrewPrompts(all).units[0].issues.some(i => i.message.includes('跨越不同'))).toBe(true)
  })
  it('projects changing states and only the references needed by the selected parent shots', () => {
    const all = sources([10, 10, 10, 10], [[0, 1], [2, 3]])
    all.director!.payload.shotBriefs![1].positions = '乙走到桌边，右手握杯'
    all.director!.payload.shotBriefs![2].positions = '乙已在门外，杯子留在桌上'
    all.director!.payload.shotBriefs![0].references = [...context.references, { assetId: 'cup', category: 'prop', description: '甲手中的杯子' }]
    all.director!.payload.shotBriefs![2].references = context.references
    const built = composeCrewPrompts(all, [{ id: 'cup', title: '杯子', url: 'https://assets.invalid/cup.png' }])
    expect(built.units[0].prompt).toContain('镜头02：乙走到桌边，右手握杯')
    expect(built.units[1].prompt).toContain('乙已在门外，杯子留在桌上')
    expect(built.units[1].prompt).not.toContain('甲在桌后，乙在门边')
    expect(built.units[0].references.some(r => r.assetId === 'cup')).toBe(true)
    expect(built.units[1].references.some(r => r.assetId === 'cup')).toBe(false)
    expect(built.units[0].prompt).not.toContain('乙已在门外')
  })
  it('protects uninterrupted acting across photographic cuts without repeating dialogue', () => {
    const all = sources([15, 15, 10], [[0, 1], [2]])
    all.acting!.payload.events![1].continuityGroup = 'sentence'
    all.acting!.payload.events![2].continuityGroup = 'sentence'
    expect(composeCrewPrompts(all).issues.some(i => i.message.includes('不可中断表演'))).toBe(true)
    all.cinematography!.payload.groups = [{ id: 'a', shotIds: ['S0'] }, { id: 'b', shotIds: ['S1', 'S2'] }]
    expect(composeCrewPrompts(all).issues).toEqual([])
  })
  it('requires all director facts up front and invalidates photography when those facts change', async () => {
    const all = sources()
    const incomplete = structuredClone(all.director!)
    incomplete.payload.shotBriefs!.pop()
    expect(validateSubmission(incomplete).some(i => i.path === 'payload.shotBriefs')).toBe(true)
    await send(all.director!)
    const changed = structuredClone(all.director!); changed.revision = 2
    changed.payload.shotBriefs![0].summary = '改变的剧情事实'
    expect((await send(changed)).status).toBe('revision_conflict')
    expect(readState(dir, scope).sources.director?.revision).toBe(1)
    changed.payload.planVersion = 'plan2'
    await send(changed)
    await send(all.acting!)
    expect((await send(all.cinematography!)).issues.some(i => i.path === 'cinematography.planVersion')).toBe(true)
    expect(snapshot.nodes).toHaveLength(0)
  })
})
