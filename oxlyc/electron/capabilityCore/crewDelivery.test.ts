import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CREW_DELIVERY_MAX_ATTEMPTS, crewDelivery, resumePendingCrewDeliveries } from './crewDelivery'
import { composeCrewPrompts } from './crewPromptComposer'
import { parseSwsPromptLayout, VIDEO_TEMPLATE_HANDHELD, VIDEO_TEMPLATE_LEGACY_HANDHELD } from '../kanban/swsPromptLayout'
import { validateSubmission, type Submission } from './crewDeliveryContract'
import { digest, readState, saveState, scopeKey, type CrewState } from './crewDeliveryStore'
import { saveCrewHandoff } from './crewHandoff'
import type { CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { createMcpProtocol } from './mcpProtocol'
import { CrewDeliveryDeferred } from './crewDeliveryResume'

const scope = { projectId: 'p1', sceneId: 'scene1', runId: 'production1' }
const context = (id: string, refs: string[]) => ({ id, title: id, summary: '甲说话，乙听后松开手。', air: '清透', activity: '帐帘静止', foreground: '桌角', ambience: '风声', positions: '甲桌后，乙桌前', axis: '桌子东西轴，机位南侧', eyelines: '甲乙相向', references: refs.map(assetId => ({ assetId, category: 'scene' as const, description: assetId })) })
function submissions(): Submission[] {
  return [
    { role: 'director', revision: 1, payload: { planVersion: 'p1', parentShotIds: ['D1', 'D2'], units: [context('U1', ['1', '2', '3']), context('U2', ['4', '5'])] } },
    { role: 'acting', revision: 1, payload: { planVersion: 'p1', events: [{ id: 'E1', parentShotId: 'D1', text: '甲：“他不会来了。”目光不移。' }, { id: 'E2', parentShotId: 'D2', text: '乙听见“不会”时嘴唇微抿，手缓缓松开。' }] } },
    { role: 'cinematography', revision: 1, payload: { planVersion: 'p1', actingRevision: 1, shots: ['1', '2'].map((id, i) => ({ id: 'S' + id, parentShotId: 'D' + id, eventIds: ['E' + id], duration: i ? 3 : 16, lens: '85mm，焦点锁定眼睛', framing: '面部特写', foreground: '桌角', midground: '乙', background: '帐帘', movement: '固定位置轻微手持', endFraming: '停在眼睛', sound: i ? '甲的画外对白连续，乙无对白' : '甲说话，风声持续', lighting: '侧逆光', lightingChange: '稳定' })), groups: [{ id: 'U1', shotIds: ['S1'] }, { id: 'U2', shotIds: ['S2'] }] } },
    { role: 'art', revision: 1, payload: { assets: ['1','2','3','4','5'].map(id => ({ id, name: '资产' + id, variant: '', view: '全貌', category: 'scene', prompt: '资产提示词' + id })) } },
  ]
}
let dir: string
let snapshot: CanvasSnapshot
let gateway: ProjectGateway
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-delivery-'))
  snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityCanvasId: 'canvas1' }
  gateway = { readDoc: vi.fn(async () => structuredClone(snapshot)), apply: vi.fn(async next => { snapshot = structuredClone(next) }), confirmPlan: vi.fn(async () => true), confirmSpend: vi.fn(async () => { throw new Error('Must never spend') }) }
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))
const send = async (s: Submission) => await crewDelivery('submit', { ...scope, ...s }, gateway, () => dir) as CrewState
const retry = async () => await crewDelivery('retry', scope, gateway, () => dir) as CrewState
async function complete() { let last!: CrewState; for (const s of submissions()) last = await send(s); return last }

describe('durable program-owned crew delivery', () => {
  it('keeps the persisted recovery budget when its project becomes unready, then resumes idempotently', async () => {
    const completed = await complete()
    const ids = snapshot.nodes.map(node => node.id)
    const indices = () => snapshot.nodes.filter(node => node.kind === 'video').map(node => node.shotIndex)
    expect(indices()).toEqual([1, 2])
    expect(snapshot.nodes.filter(node => node.kind === 'image').every(node => node.shotIndex === undefined)).toBe(true)
    completed.status = 'delivery_pending'
    completed.deliveryAttempt = { sourceHash: digest(completed.sources), attempts: 1, phase: 'pending' }
    saveState(dir, completed)
    vi.mocked(gateway.readDoc).mockRejectedValueOnce(new CrewDeliveryDeferred('project switched'))
    const pending = await crewDelivery('retry', scope, gateway, () => dir, { resumePending: true }) as CrewState
    expect(pending.deliveryAttempt).toMatchObject({ attempts: 1, phase: 'pending' })
    expect(readState(dir, scope).deliveryAttempt).toMatchObject({ attempts: 1, phase: 'pending' })
    await crewDelivery('retry', scope, gateway, () => dir, { resumePending: true })
    expect(snapshot.nodes.map(node => node.id)).toEqual(ids)
    expect(indices()).toEqual([1, 2])
    expect(readState(dir, scope).deliveryAttempt).toMatchObject({ attempts: 2, phase: 'complete' })
  })

  it('cancels a queued opening before publication without changing the saved recovery state', async () => {
    const completed = await complete()
    completed.status = 'delivery_pending'
    completed.deliveryAttempt = { sourceHash: digest(completed.sources), attempts: 1, phase: 'pending' }
    saveState(dir, completed)
    const saved = fs.readFileSync(path.join(dir, 'state.json'), 'utf8')
    vi.mocked(gateway.readDoc).mockClear()
    await crewDelivery('retry', scope, gateway, () => dir, { resumePending: true, isResumeCurrent: () => false })
    expect(gateway.readDoc).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).toBe(saved)
  })

  it('keeps a successful write recoverable if the project switches before readback', async () => {
    const completed = await complete()
    completed.status = 'delivery_pending'; completed.nodeIds = {}
    completed.deliveryAttempt = { sourceHash: digest(completed.sources), attempts: 0, phase: 'pending' }
    saveState(dir, completed)
    snapshot = { ...snapshot, nodes: [], edges: [] }
    vi.mocked(gateway.apply).mockImplementationOnce(async next => {
      snapshot = structuredClone(next)
      vi.mocked(gateway.readDoc).mockRejectedValueOnce(new CrewDeliveryDeferred('project switched after apply'))
    })
    await crewDelivery('retry', scope, gateway, () => dir, { resumePending: true })
    const ids = snapshot.nodes.map(node => node.id)
    expect(ids).toHaveLength(7)
    expect(readState(dir, scope).deliveryAttempt).toMatchObject({ attempts: 0, phase: 'pending' })
    vi.mocked(gateway.apply).mockClear()
    await crewDelivery('retry', scope, gateway, () => dir, { resumePending: true })
    expect(snapshot.nodes.map(node => node.id)).toEqual(ids)
    expect(snapshot.edges).toHaveLength(5)
    expect(gateway.apply).not.toHaveBeenCalled()
    expect(readState(dir, scope).deliveryAttempt).toMatchObject({ attempts: 1, phase: 'complete' })
  })

  it('preserves per-shot handheld changes without imposing gentle shake or short-shot timing', () => {
    const records = submissions()
    const dp = records[2].payload as { shots: Array<{ movement: string }> }
    const movements = [
      '轻微手持缓推；他停住时停止位移，保留呼吸感起伏。',
      '随奔跑转为战地式剧烈手持；停步时回落为受控起伏，动作仍清晰。',
    ]
    dp.shots.forEach((shot, index) => { shot.movement = movements[index] })
    const original = structuredClone(records)
    const built = composeCrewPrompts(Object.fromEntries(records.map(s => [s.role, s])))
    expect(built.issues).toEqual([])
    expect(built.units.map(u => u.duration)).toEqual([16, 3])
    built.units.forEach((unit, index) => {
      expect(unit.prompt).toContain(`镜头运动：${movements[index]}`)
      expect(unit.prompt).not.toContain(VIDEO_TEMPLATE_HANDHELD)
      expect(unit.prompt).not.toContain(VIDEO_TEMPLATE_LEGACY_HANDHELD)
      expect(parseSwsPromptLayout(unit.prompt)?.timing).toHaveLength(1)
    })
    expect(records).toEqual(original)
  })
  it('delivers mixed handheld and special camera movement without injecting a conflicting handheld header', async () => {
    const records = submissions()
    const dp = records[2].payload as { shots: Array<{ movement: string }> }
    dp.shots[0].movement = '常规轻微手持呼吸感，缓慢横移后停住位移。'
    dp.shots[1].movement = '采用道具绑定视点，物件相对画框稳定，沿既定动作收束，不叠加自由漂移。'
    for (const record of records) await send(record)
    const videos = snapshot.nodes.filter(node => node.meta?.crewItemId?.startsWith('unit:'))
    expect(videos).toHaveLength(2)
    const saved = readState(dir, scope)
    saved.units.forEach((unit, index) => {
      expect(unit.prompt).toContain(`镜头运动：${dp.shots[index].movement}`)
      expect(unit.prompt).not.toContain(VIDEO_TEMPLATE_HANDHELD)
      expect(unit.prompt).not.toContain(VIDEO_TEMPLATE_LEGACY_HANDHELD)
      expect(parseSwsPromptLayout(unit.prompt)?.timing).toHaveLength(1)
    })
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('routes on-demand source reads through status without publishing or rereading live script', async () => {
    const source = path.join(dir, 'script.txt')
    fs.writeFileSync(source, '甲：原始台词。\n乙转头。')
    const state = readState(dir, scope)
    state.sources.director = { role: 'director', revision: 1, payload: { handoff: { synopsis: '梗概', notes: '完整导演成果', source: { path: 'script.txt' } } } }
    state.handoffId = saveCrewHandoff(state, dir, () => source)
    saveState(dir, state)
    fs.writeFileSync(source, '未经交接的新版本')
    const handoff = await crewDelivery('status', { ...scope, handoffId: state.handoffId, view: 'handoff', forRole: 'cinematography' }, gateway, () => dir) as { content: string }
    expect(handoff.content).toContain('完整导演成果')
    expect(handoff.content).not.toContain('原始台词')
    const original = await crewDelivery('status', { ...scope, handoffId: state.handoffId, view: 'source', startLine: 1, endLine: 1 }, gateway, () => dir)
    expect(original).toMatchObject({ content: '甲：原始台词。', sourceAvailable: true, complete: true })
    expect(gateway.readDoc).not.toHaveBeenCalled()
    expect(gateway.apply).not.toHaveBeenCalled()
  })
  it('preserves accepted creative output and canvas publication when a handoff snapshot cannot be written', async () => {
    fs.writeFileSync(path.join(dir, 'handoffs'), 'unavailable directory')
    const state = await complete()
    expect(state.handoffId).toBeUndefined()
    expect(state.handoffError).toContain('正式成果已保存')
    expect(readState(dir, scope).sources.cinematography).toEqual(submissions()[2])
    expect(snapshot.nodes).toHaveLength(7)
  })
  it('publishes 5 assets and 2 videos with exact per-unit references; retries do not duplicate', async () => {
    const state = await complete()
    expect(state.status).toBe('waiting_assets')
    expect(state).toMatchObject({ deliveredUnits: ['U1', 'U2'], waitingAssets: ['1', '2', '3', '4', '5'] })
    expect(snapshot.nodes).toHaveLength(7)
    expect(snapshot.edges).toHaveLength(5)
    for (const [unit, ids] of [['U1', ['1','2','3']], ['U2', ['4','5']]] as const) {
      const target = snapshot.nodes.find(n => n.meta?.crewItemId === 'unit:' + unit)!
      expect(snapshot.edges.filter(e => e.target === target.id).map(e => snapshot.nodes.find(n => n.id === e.source)!.meta!.crewAssetId)).toEqual(ids)
    }
    const ids = snapshot.nodes.map(n => n.id)
    await retry()
    expect(snapshot.nodes.map(n => n.id)).toEqual(ids)
    expect(snapshot.edges).toHaveLength(5)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('accepts 16-second dramatic monologue without a short-shot gate and keeps exact speech once', async () => {
    const sources = Object.fromEntries(submissions().map(s => [s.role, s]))
    const built = composeCrewPrompts(sources, ['1','2','3','4','5'].map(id => ({ id, title: id })))
    expect(built.issues).toEqual([])
    expect(built.units[0].issues).toEqual([])
    expect(built.units[0].duration).toBe(16)
    const text = built.units.map(u => u.prompt).join('\n')
    expect(text.match(/他不会来了。/g)).toHaveLength(1)
    expect(text.match(/画面起幅首帧参考@首帧图片/g)).toHaveLength(2)
    expect(text).toContain('甲的画外对白连续，乙无对白')
  })
  it('saves previews and automatically recovers transient canvas access without re-submitting roles', async () => {
    for (const s of submissions().slice(0, 2)) await send(s)
    vi.mocked(gateway.readDoc).mockRejectedValueOnce(new Error('renderer offline'))
    const result = await send(submissions()[2])
    expect(result.status).toBe('waiting') // Art is still missing, but the technical failure recovered.
    expect(result.deliveryAttempt).toMatchObject({ attempts: 2, phase: 'complete' })
    expect(readState(dir, scope).units[0].prompt).toContain('他不会来了。')
    await send(submissions()[3])
    expect((await retry()).status).toBe('waiting_assets')
    expect(snapshot.nodes).toHaveLength(7)
  })
  it('preserves assembly if apply fails and retries only publication', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    vi.mocked(gateway.apply).mockRejectedValueOnce(new Error('write failed'))
    expect((await send(submissions()[3])).status).toBe('waiting_assets')
    expect(gateway.apply).toHaveBeenCalledTimes(2)
    expect(readState(dir, scope).units).toHaveLength(2)
    expect((await retry()).status).toBe('waiting_assets')
    expect(snapshot.nodes).toHaveLength(7)
  })
  it('recovers a successful apply whose reply was lost without creating duplicates', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    vi.mocked(gateway.apply).mockImplementationOnce(async next => { snapshot = structuredClone(next); throw new Error('reply lost') })
    await send(submissions()[3])
    expect(snapshot.nodes).toHaveLength(7)
    await retry()
    expect(snapshot.nodes).toHaveLength(7)
    expect(Object.keys(readState(dir, scope).nodeIds)).toHaveLength(7)
  })
  it('does not overwrite manually edited/locked/generated video nodes', async () => {
    await complete()
    const video = snapshot.nodes.find(n => n.kind === 'video')!
    video.prompt = '用户手改'
    const director = submissions()[0]; director.revision = 2
    director.payload.planVersion = 'p2'
    director.payload.units![0].summary = '新版概述'
    await send(director)
    const acting = submissions()[1]; acting.revision = 2; acting.payload.planVersion = 'p2'
    await send(acting)
    const dp = submissions()[2]; dp.revision = 2; dp.payload.planVersion = 'p2'; dp.payload.actingRevision = 2
    const result = await send(dp)
    expect(snapshot.nodes.find(n => n.id === video.id)!.prompt).toBe('用户手改')
    expect(result.units[0].prompt).toContain('新版概述')
    expect(result.issues.some(i => i.message.includes('手改'))).toBe(true)
  })
  it('renaming assets does not change identity and real image URLs replace text-only references', async () => {
    await complete()
    for (const n of snapshot.nodes.filter(n => n.kind === 'image')) { n.title = '用户改名'; n.result = { type: 'image', url: 'oxlyc-local://' + n.meta!.crewAssetId + '.png' } }
    const state = await retry()
    expect(state.status).toBe('delivered')
    expect(state.units[0].prompt).toContain('@[asset:')
    expect(snapshot.edges).toHaveLength(5)
  })
  it('keeps invalid submissions as receipts without replacing a valid version', async () => {
    await send(submissions()[0])
    const broken = submissions()[0]; broken.revision = 2; broken.payload.parentShotIds = ['D1','D1']
    const result = await send(broken)
    expect(result.status).toBe('needs_fields')
    expect(readState(dir, scope).sources.director!.revision).toBe(1)
    expect(fs.readdirSync(path.join(dir, 'submissions'))).toHaveLength(2)
  })
  it('rejects conflicting revisions while retaining the submitted draft', async () => {
    await send(submissions()[0])
    const conflicting = submissions()[0]; conflicting.payload.planVersion = 'changed'
    expect((await send(conflicting)).status).toBe('revision_conflict')
    expect(readState(dir, scope).sources.director!.payload.planVersion).toBe('p1')
  })
  it('does not force photography to resubmit when acting only advances its revision', async () => {
    await complete()
    const acting = submissions()[1]; acting.revision = 2
    const state = await send(acting)
    expect(state.status).toBe('waiting_assets')
    expect(state.issues.some(i => i.path === 'cinematography.actingRevision')).toBe(false)
    expect(state.sources.cinematography!.payload.actingRevision).toBe(1)
    expect(state.units).toHaveLength(2)
    expect(snapshot.nodes).toHaveLength(7)
  })
  it('never publishes into a different canvas on retry', async () => {
    await complete()
    snapshot = { nodes: [], edges: [], capabilityCanvasId: 'other-canvas' }
    expect((await retry()).status).toBe('delivery_pending')
    expect(snapshot.nodes).toHaveLength(0)
  })
  it('preserves concurrent canvas edits and automatically retries against the fresh snapshot', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    let reads = 0
    vi.mocked(gateway.readDoc).mockImplementation(async () => {
      reads++
      if (reads === 2) snapshot.nodes.push({ id: 'user-node', kind: 'text', title: 'user edit', position: { x: 0, y: 0 } })
      return structuredClone(snapshot)
    })
    expect((await send(submissions()[3])).status).toBe('waiting_assets')
    expect(snapshot.nodes.some(n => n.id === 'user-node')).toBe(true)
    expect(snapshot.nodes).toHaveLength(8)
  })
  it('validates event coverage and original parent order rather than creative shot lengths', () => {
    const sources = Object.fromEntries(submissions().map(s => [s.role, s]))
    sources.cinematography.payload.shots![1].eventIds = ['E1']
    const result = composeCrewPrompts(sources)
    expect(result.issues.some(i => i.path.endsWith('eventIds'))).toBe(true)
    expect(result.units[0].prompt).toContain('他不会来了。')
    expect(validateSubmission(submissions()[2])).toEqual([])
  })
  it('bounds failed writes, persists the failure and leaves status reads free of mutations', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    vi.mocked(gateway.apply).mockRejectedValue(new Error('offline'))
    const result = await send(submissions()[3])
    expect(result).toMatchObject({ status: 'delivery_pending', deliveryAttempt: { phase: 'blocked', attempts: CREW_DELIVERY_MAX_ATTEMPTS, lastError: 'offline' } })
    expect(gateway.apply).toHaveBeenCalledTimes(CREW_DELIVERY_MAX_ATTEMPTS)
    const reads = vi.mocked(gateway.readDoc).mock.calls.length
    await crewDelivery('status', scope, gateway, () => dir)
    await send(submissions()[3]) // Repeating identical submission cannot reset an exhausted budget.
    expect(gateway.apply).toHaveBeenCalledTimes(CREW_DELIVERY_MAX_ATTEMPTS)
    expect(gateway.readDoc).toHaveBeenCalledTimes(reads)
    expect(readState(dir, scope).units).toHaveLength(2)
    vi.mocked(gateway.apply).mockImplementation(async next => { snapshot = structuredClone(next) })
    expect((await retry()).status).toBe('waiting_assets')
    expect(snapshot.nodes).toHaveLength(7)
  })
  it('resumes an interrupted persisted attempt on project reopen without touching other scopes', async () => {
    const root = path.join(dir, 'deliveries')
    const runDir = path.join(root, scopeKey(scope))
    const state = readState(runDir, scope)
    state.sources = Object.fromEntries(submissions().map(s => [s.role, s]))
    state.status = 'assembled'
    state.deliveryAttempt = { sourceHash: digest(state.sources), attempts: 1, phase: 'running' }
    saveState(runDir, state)
    const unrelated = { ...scope, projectId: 'other-project' }
    saveState(path.join(root, scopeKey(unrelated)), { ...state, scope: unrelated })
    const results = await resumePendingCrewDeliveries(scope.projectId, gateway, root)
    expect(results).toHaveLength(1)
    expect(readState(runDir, scope)).toMatchObject({ status: 'waiting_assets', deliveryAttempt: { attempts: 2, phase: 'complete' } })
    expect(snapshot.nodes).toHaveLength(7)
    expect(await resumePendingCrewDeliveries(scope.projectId, gateway, root)).toEqual([])
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('detects a corrupted node body on readback and preserves it instead of overwriting a possible user edit', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    vi.mocked(gateway.apply).mockImplementationOnce(async next => {
      snapshot = structuredClone(next)
      snapshot.nodes.find(n => n.kind === 'video')!.prompt = 'different body after apply'
    })
    const result = await send(submissions()[3])
    expect(result.status).toBe('waiting')
    expect(result.deliveryAttempt?.attempts).toBe(2)
    expect(result.issues.some(issue => issue.message.includes('手改'))).toBe(true)
    expect(snapshot.nodes.some(n => n.prompt === 'different body after apply')).toBe(true)
    expect(result.units[0].prompt).toContain('他不会来了。')
    expect(snapshot.nodes).toHaveLength(7)
  })
  it('repairs a missing reference edge through program retry without rebuilding nodes', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    vi.mocked(gateway.apply).mockImplementationOnce(async next => { snapshot = structuredClone(next); snapshot.edges.pop() })
    const result = await send(submissions()[3])
    expect(result.deliveryAttempt?.attempts).toBe(2)
    expect(snapshot.nodes).toHaveLength(7)
    expect(snapshot.edges).toHaveLength(5)
  })
  it('never repeats a denied plan confirmation as part of automatic recovery', async () => {
    for (const s of submissions().slice(0, 3)) await send(s)
    vi.mocked(gateway.confirmPlan).mockResolvedValue(false)
    expect((await send(submissions()[3])).deliveryAttempt).toMatchObject({ attempts: 1, phase: 'blocked' })
    expect(gateway.confirmPlan).toHaveBeenCalledTimes(1)
    expect(gateway.apply).not.toHaveBeenCalled()
  })
  it('automates revisions atomically and rejects a late same-role overwrite while permitting identical retries', async () => {
    const original = submissions()[0]
    const changed = structuredClone(original)
    changed.payload.units![0].summary = '迟到的另一稿'
    const [accepted, stale] = await Promise.all([
      crewDelivery('submit', { ...scope, ...original }, gateway, () => dir, { autoRevision: true, expectedRevision: 0 }),
      crewDelivery('submit', { ...scope, ...changed }, gateway, () => dir, { autoRevision: true, expectedRevision: 0 }),
    ]) as CrewState[]
    expect(accepted.sources.director!.revision).toBe(1)
    expect(stale.status).toBe('stale_submission')
    expect(readState(dir, scope).sources.director!.payload.units![0].summary).not.toBe('迟到的另一稿')
    const again = await crewDelivery('submit', { ...scope, ...original }, gateway, () => dir, { autoRevision: true, expectedRevision: 0 }) as CrewState
    expect(again.sources.director!.revision).toBe(1)
    expect(fs.readdirSync(path.join(dir, 'submissions'))).toHaveLength(3)
  })
  it('ignores untrusted autoRevision fields on the legacy API', async () => {
    const original = submissions()[0]
    await send(original)
    original.payload.units![0].summary = '不能同修订号覆盖'
    const result = await crewDelivery('submit', { ...scope, ...original, autoRevision: true }, gateway, () => dir) as CrewState
    expect(result.status).toBe('revision_conflict')
  })
  it('preserves original role submissions across director metadata edits but requests review of changed intent', async () => {
    await complete()
    const before = readState(dir, scope)
    const director = submissions()[0]
    director.revision = 2
    director.payload.planVersion = 'p2'
    director.payload.handoff = { synopsis: '新的解释', notes: '请核对新的意图解释是否影响表演', source: { path: 'script.txt' } }
    const result = await send(director)
    expect(result.status).toBe('waiting_assets')
    expect(result.reviewNotices?.[0].message).toContain('核对意图')
    expect(result.sources.acting).toEqual(before.sources.acting)
    expect(result.sources.cinematography).toEqual(before.sources.cinematography)
    expect(result.units.map(unit => unit.prompt)).toEqual(before.units.map(unit => unit.prompt))
    expect(result.issues.some(issue => issue.path.endsWith('planVersion'))).toBe(false)
  })
  it('accepts analysis-only director edits without requiring a new creative plan version', async () => {
    await complete()
    const director = submissions()[0]
    director.revision = 2
    director.payload.handoff = { synopsis: '导演分析', notes: '补充说明，既定镜头事实保持', source: { path: 'script.txt' } }
    const result = await send(director)
    expect(result.status).toBe('waiting_assets')
    expect(result.sources.director!.payload.planVersion).toBe('p1')
    expect(result.sources.acting!.revision).toBe(1)
  })
  it('does not let reused legacy plan identifiers reinterpret a late acting submission as current', async () => {
    await complete()
    const director = submissions()[0]
    director.revision = 2
    director.payload.units![0].positions = '甲在门外，乙在桌后'
    expect((await send(director)).status).toBe('revision_conflict')
    director.payload.planVersion = 'p2'
    const changed = await send(director)
    expect(changed.issues.filter(issue => issue.path.endsWith('planVersion'))).toHaveLength(2)
    const reused = structuredClone(director)
    reused.revision = 3; reused.payload.planVersion = 'p1'
    expect((await send(reused)).status).toBe('revision_conflict')
    const late = submissions()[1]; late.revision = 2
    const afterLate = await send(late)
    expect(afterLate.issues.some(issue => issue.path === 'acting.planVersion')).toBe(true)
    expect(afterLate.issues.some(issue => issue.path === 'cinematography.planVersion')).toBe(true)
  })
  it('keeps a real acting text change dependent on photography review', async () => {
    await complete()
    const acting = submissions()[1]
    acting.revision = 2
    acting.payload.events![0].text = '甲转身后说：“他不会来了。”'
    const result = await send(acting)
    expect(result.status).toBe('waiting')
    expect(result.issues.some(issue => issue.path === 'cinematography.actingRevision')).toBe(true)
  })
  it('exposes submission/status/retry over the actual MCP protocol', async () => {
    const responses: unknown[] = []
    const invoke = vi.fn(async (_method: string, args: Record<string, unknown>) => args)
    const protocol = createMcpProtocol({ send: m => responses.push(m), invoke, isAppOpen: () => true })
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    expect(JSON.stringify(responses)).toContain('oxlyc_submit_crew')
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'oxlyc_submit_crew', arguments: { ...scope, ...submissions()[0] } } })
    expect(invoke).toHaveBeenCalledWith('crew.submit', { ...scope, ...submissions()[0] })
    const handoff = { ...scope, view: 'handoff', forRole: 'cinematography', handoffId: 'a'.repeat(64), offset: 16000, version: 'fixed' }
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'oxlyc_crew_status', arguments: handoff } })
    expect(invoke).toHaveBeenCalledWith('crew.status', handoff)
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'oxlyc_read_crew_source', arguments: { projectId: scope.projectId } } })
    expect(invoke).toHaveBeenCalledWith('crew.source', { projectId: scope.projectId })
    const source = { ...scope, view: 'source', handoffId: 'b'.repeat(64), startLine: 2, endLine: 5, offset: 0 }
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'oxlyc_crew_status', arguments: source } })
    expect(invoke).toHaveBeenCalledWith('crew.status', source)
  })
})
