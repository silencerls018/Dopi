import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crewWork } from './crewWork'
import { crewDelivery } from './crewDelivery'
import { scopeKey } from './crewDeliveryStore'
import { readWork, bindWork, boundWork, saveWork, type WorkCaller } from './crewWorkStore'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import type { ProjectGateway } from './gateway'
import type { CanvasSnapshot } from './canvasGraph'
import type { CrewRole } from './crewDeliveryContract'
import { createMcpProtocol } from './mcpProtocol'
import { numberCreativePayload } from './crewWorkPayload'
import { CREW_EDITABLE_SOUND_POLICY } from '../shared/crewSoundPolicy'
import type { analysisTrace } from './crewAnalysis'

let root: string, canvas: CanvasSnapshot, gateway: ProjectGateway
vi.mock('../projects/repository', () => ({
  projectDirById: () => root,
  resolveProjectRelativePath: (_id: string, relative: string) => resolveWorkspaceRelativePath(root, relative),
}))
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-creative-only-'))
  fs.writeFileSync(path.join(root, 'script.md'), '前场\n甲说：“你走吧。”手仍握着门把。\n乙看向他的手。\n后场', 'utf8')
  canvas = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityCanvasId: 'canvas' }
  gateway = { readDoc: vi.fn(async () => structuredClone(canvas)), apply: vi.fn(async next => { canvas = structuredClone(next) }), confirmPlan: vi.fn(async () => true), confirmSpend: vi.fn(async () => { throw new Error('No generation') }) }
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
const caller = (role: CrewRole = 'director', turnId = 'turn-1'): WorkCaller => ({ projectId: 'project-a', role, sessionId: `${role}-session`, turnId })
type WorkTestResponse = { workRef: string; current: { status: string; workRef: string; snapshotIsCurrent: boolean }; status: string; savedPath: string; content: string; issues: { path: string; message: string }[]; works: { workRef: string }[]; unavailable: string[]; legacy: { workRef: string }[]; analysis: ReturnType<typeof analysisTrace> }
const call = async (args: Record<string, unknown>, who = caller()) => await crewWork({ ...who, ...args }, gateway, () => root) as WorkTestResponse
const begin = (who = caller()) => call({ action: 'start', source: { path: 'script.md', startLine: 2, endLine: 3 }, sceneLabel: '门口' }, who)
const director = () => ({
  parentShotIds: ['门口'], contexts: [{ id: '门前', title: '门前', air: '清透', activity: '门半开', foreground: '门框', ambience: '风声', score: '无配乐', positions: '甲门内、乙门外', axis: '门口两人连线同侧', eyelines: '甲看乙，乙看手', references: [{ name: '门口', category: 'scene', description: '门口文字设定' }] }],
  shotBriefs: [{ id: '门口', contextId: '门前', summary: '甲让乙走，仍握着门把。' }],
  handoff: { synopsis: '两人在门口道别。', notes: '言语放行与手的挽留形成落差。', analysis: [{ source: { startLine: 2, endLine: 3 }, interpretation: '手的停留可能表示不舍，保留另一种读法。', intent: '让观众看见话语与动作的落差。', parentShotIds: ['门口'] }] },
})
const acting = () => ({ events: [{ id: '握门把', parentShotId: '门口', text: '甲说：“你走吧。”手仍握着门把。乙看向他的手。' }] })
const doorway = () => ({
  scene: '门口', anchors: [{ name: '门框', location: '东西两侧墙体间的门口' }],
  characters: [
    { name: '甲', anchor: '门框', position: '门内右侧', appearance: '黑外套', posture: '站立', bodyFacing: '门外', faceFacing: '门外', gazeTarget: '乙', expression: '克制', actionPhase: '握住门把', contact: '右手握门把' },
    { name: '乙', anchor: '门框', position: '门外中线', appearance: '灰外套', posture: '站立', bodyFacing: '门内', faceFacing: '门内', gazeTarget: '甲握门把的手', expression: '迟疑', actionPhase: '静候', contact: '无持物' },
  ],
  props: [{ name: '门把', anchor: '门框', position: '木门内侧右缘', state: '由甲握住' }],
  lighting: '门外柔光', environment: '木门半开，无雨', sound: '门外风声', dialoguePhase: '甲开口前',
})
const photography = () => ({
  shots: [{ id: '手', parentShotId: '门口', eventIds: ['握门把'], title: '甲握门把·手部特写', summary: '甲让乙离开，甲仍握着入口门把。', focus: '焦点保持在甲握入口门把的手上', cameraPosition: '入口内侧，镜头朝向甲的右手', worldContinuity: {initial: doorway(), end: {...doorway(), dialoguePhase: '甲已说完，乙沉默'}}, duration: 4, lens: '85mm，浅景深', framing: '手部特写', foreground: '门框', midground: '手', background: '虚化的乙', movement: '缓推至手后停止', endFraming: '停在握紧的手', sound: '甲画外说话，乙不开口', lighting: '门外柔光', lightingChange: '保持柔光稳定',
    spatialContinuity: { axisId: '门口两人关系', axisEnds: ['甲', '乙'], sideAnchors: { A: '入口东侧门框', B: '入口西侧墙面' }, allowedSides: ['A'], cameraSides: ['A'], eyelines: [{ character: '甲', target: '乙', screenDirection: 'notVisible' }, { character: '乙', target: '甲握门把的手', screenDirection: 'left' }] },
  }],
  groups: [{ id: '门口单元', shotIds: ['手'], performanceTimeline: [{ eventId: '握门把', start: 0, end: 4 }] }],
})

const legacyPhotography = () => {
  const draft = photography()
  return {
    shots: draft.shots.map(({ spatialContinuity: _spatial, worldContinuity: _world, ...shot }) => ({...shot, opening: '甲站在门内握把手，乙在门外。'})),
    groups: draft.groups.map(({ performanceTimeline: _timeline, ...group }) => group),
  }
}

describe('creative-only work with immutable native task context', () => {
  it('stages small camera batches, catches a bad cut locally and publishes the complete scene only once', async () => {
    await begin()
    const d = await call({ action: 'submit', payload: director() })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const camera = caller('cinematography')
    const ref = a.workRef
    const first = photography().shots[0]
    const { id: _id, ...base } = first
    const second = { ...base, eventIds: [], duration: 3, framing: '乙侧脸近景',
      spatialContinuity: { sameAxis: true, cameraSides: ['A'], directions: { 甲: 'notVisible', 乙: 'left' } },
      worldContinuity: { endDelta: { dialoguePhase: '乙沉默，甲已收声', characters: [{ name: '乙', expression: '迟疑' }] } } }
    const stage = (part: number, shot: unknown, who = camera) => call({
      action: 'stage', workRef: ref, part, payload: { shots: [shot] },
    }, who)
    const finish = (end: number, shotParts = 2, who = camera) => call({ action: 'submit', workRef: ref, payload: {
      shotParts, groups: [{ shotIndexes: [1, 2], performanceTimeline: [{ eventId: '握门把', start: 0, end }] }],
    } }, who)
    const initialState = readWork(root, camera.projectId, ref)
    const writes = vi.mocked(gateway.apply).mock.calls.length
    expect((await stage(1, first, caller('acting'))).status).toBe('needs_fields')
    expect((await stage(2, second)).status).toBe('needs_fields')
    expect(await stage(1, first)).toMatchObject({ status: 'staged', nextPart: 2, shots: 1, seconds: 4 })
    expect(await stage(1, first)).toMatchObject({ status: 'staged', nextPart: 2, shots: 1, seconds: 4 })
    expect(await stage(2, { ...second, worldContinuity: { endDelta: { anchors: [] } } }))
      .toMatchObject({ status: 'needs_fields', issues: [{ part: 2, shotInPart: 1 }] })
    expect(await stage(2, second)).toMatchObject({ status: 'staged', nextPart: 3, seconds: 7 })
    expect(await stage(2, { ...second, duration: 9 })).toMatchObject({ status: 'needs_fields', issues: [{ part: 2, shotInPart: 1 }] })
    expect(await stage(2, { ...second, worldContinuity: { endDelta: { characters: [{ name: '甲', position: '门外' }] } } }))
      .toMatchObject({ status: 'needs_fields', issues: [expect.objectContaining({ part: 2 })] })
    expect(await call({ action: 'read', workRef: ref }, camera)).toMatchObject({ staged: { shots: 2, seconds: 7 } })
    expect((await finish(7, 1)).status).toBe('needs_fields')
    expect((await finish(4)).status).toBe('needs_fields')
    expect(gateway.apply).toHaveBeenCalledTimes(writes)
    expect(readWork(root, camera.projectId, ref)).toEqual(initialState)

    const resumed = caller('cinematography', 'new-turn')
    expect((await finish(7, 2, resumed)).status).toBe('needs_fields')
    const pending = await call({ action: 'read', workRef: ref }, resumed) as unknown as { staged: { candidates: { resumeDraft: string }[] } }
    const resumeDraft = pending.staged.candidates[0].resumeDraft
    await expect(call({ action: 'read', workRef: ref, resumeDraft }, caller())).rejects.toThrow('摄影')
    await expect(call({ action: 'read', workRef: ref, resumeDraft: 'a'.repeat(64) }, resumed)).rejects.toThrow('暂存稿')
    expect(await call({ action: 'read', workRef: ref, resumeDraft }, resumed)).toMatchObject({ staged: {
      nextPart: 3, seconds: 7, lastEnd: { dialoguePhase: '乙沉默，甲已收声' },
    } })
    const completed = await finish(7, 2, resumed)
    expect(completed.status).toBe('delivered')
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.nodes[0].prompt!.split('你走吧。')).toHaveLength(2)
    expect(canvas.nodes[0].prompt).not.toMatch(/endDelta|sameAxis|shotParts/)
    const shots = readWork(root, camera.projectId, completed.workRef).sources.cinematography!.payload.shots!
    expect(shots[1].worldContinuity!.end.anchors).toEqual(first.worldContinuity.initial.anchors)
    expect(shots[1].worldContinuity!.end.characters[0]).toEqual(first.worldContinuity.end.characters[0])
    expect(shots[1].spatialContinuity?.eyelines[1].target).toBe('甲握门把的手')
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })

  it('returns an unmotivated nine-second picture to photography, preserving the voice and its original time', async () => {
    await begin()
    const brief = director()
    brief.handoff.notes = '甲在犹豫。'.repeat(4000)
    const d = await call({ action: 'submit', payload: brief })
    const line = '甲内心旁白：“你走吧。我还有很多话想说，可是我想先看你平安离开。”'
    const a = await call({ action: 'submit', workRef: d.workRef, payload: {
      events: [{ ...acting().events[0], text: line, estSeconds: 9, timingBasis: '旁白含停顿，共9秒' }],
    } }, caller('acting'))
    const camera = caller('cinematography')
    const view = await call({ action: 'read', workRef: a.workRef }, camera)
    for (const term of ['J-cut', 'L-cut', '反应镜头', '内心旁白', 'continuousTake']) expect(view.content).toContain(term)
    const draft = photography()
    const shot = draft.shots[0]
    shot.duration = 9
    shot.sound = '甲的内心旁白，乙听不见，二人均不开口。'
    const timeline = [{ eventId: '握门把', start: 0, end: 9, timingBasis: '完整保留原声速和停顿' }]
    const submit = (shots: unknown[]) => call({ action: 'submit', workRef: a.workRef, payload: {
      shots, groups: [{ shotIndexes: shots.map((_, i) => i + 1), performanceTimeline: timeline }],
    } }, camera)
    const rejected = await submit([shot])
    expect(rejected).toMatchObject({ status: 'needs_fields', workRef: a.workRef, issues: [
      { path: 'payload.shots[0].duration', message: expect.stringContaining('9秒') },
    ] })
    expect(fs.existsSync(rejected.savedPath)).toBe(true)
    expect(canvas.nodes).toHaveLength(0)
    const first = { ...shot, duration: 3, framing: '甲的侧脸近景', worldContinuity: {
      initial: doorway(), end: { ...doorway(), dialoguePhase: '甲的内心旁白刚起' },
    } }
    const middle = { ...shot, id: '门把', duration: 2, eventIds: [], worldContinuity: {
      end: { ...doorway(), dialoguePhase: '甲的内心旁白仍在继续' },
    } }
    const last = { ...shot, id: '乙', duration: 4, eventIds: [], framing: '乙望着门把的侧脸近景',
      worldContinuity: { end: { ...doorway(), dialoguePhase: '甲的内心旁白结束' } } }
    const accepted = await submit([first, middle, last])
    expect(accepted.status).toBe('delivered')
    expect(canvas.nodes).toHaveLength(1)
    const prompt = canvas.nodes[0].prompt!
    expect(prompt.split(line)).toHaveLength(2)
    for (const text of ['跨镜 0–9秒', '镜头01｜0–3秒', '镜头02｜3–5秒', '镜头03｜5–9秒']) expect(prompt).toContain(text)
    expect(prompt).not.toContain('continuousTake')
    expect(canvas.nodes[0].meta?.crewAuthoredDuration).toBe(9)
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })

  it('locates an omitted frozen source line before first submission and preserves a later dialogue revision', async () => {
    await begin()
    const draft = director()
    draft.contexts[0].references.push({ name: '甲', category: 'character', description: '黑外套' })
    const d = await call({ action: 'submit', payload: draft })
    const omitted = { events: [{ parentShotId: '门口', text: '甲握着门把。' }] }
    const initial = await call({ action: 'submit', workRef: d.workRef, payload: omitted }, caller('acting'))
    expect(initial).toMatchObject({ status: 'needs_fields', issues: [{ path: 'acting.events', message: expect.stringContaining('第2行 甲') }] })
    const accepted = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const revision = await call({ action: 'submit', workRef: accepted.workRef, payload: omitted }, caller('acting', 'revision'))
    expect(revision).toMatchObject({ sourceDialogueNotices: [{ path: 'acting.events', message: expect.stringContaining('你走吧。') }] })
    expect(readWork(root, 'project-a', revision.workRef).sources.acting?.payload.events?.[0].text).toBe('甲握着门把。')
  })

  it('runs director → acting → cinematography with program-owned identity, citation and canvas delivery', async () => {
    const start = await begin()
    const d = await call({ action: 'submit', payload: director() })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const c = await call({ action: 'submit', workRef: a.workRef, payload: photography() }, caller('cinematography'))
    expect(c.status).toBe('delivered')
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.nodes[0].prompt).toContain('甲说：“你走吧。”')
    expect(canvas.nodes[0].prompt).not.toContain('可能表示不舍')
    expect(c.analysis[0]).toMatchObject({ source: { path: 'script.md', startLine: 2, endLine: 3 }, performance: [{ id: '握门把' }], cinematography: [{ id: '手', eventIds: ['握门把'] }] })
    const saved = readWork(root, 'project-a', c.workRef)
    expect(saved.sources.director?.payload.handoff?.analysis?.[0].source.quote).toBe('甲说：“你走吧。”手仍握着门把。\n乙看向他的手。')
    expect(saved.sources.acting?.payload.planVersion).toBe(saved.sources.director?.payload.planVersion)
    expect(saved.sources.cinematography?.payload.actingRevision).toBe(1)
    expect(saved.templateVersion).toBe(2)
    expect(saved.coverageVersion).toBe(1)
    expect(saved.continuityVersion).toBe(1)
    expect(saved.sources.director?.payload.templateVersion).toBe(2)
    expect(saved.sources.acting?.payload.templateVersion).toBe(2)
    expect(saved.sources.cinematography?.payload.templateVersion).toBe(2)
    for (const role of ['director', 'acting', 'cinematography'] as const) expect(saved.sources[role]?.payload.coverageVersion).toBe(1)
    expect(canvas.nodes[0].prompt).toContain('运镜：缓推至手后停止')
    expect(canvas.nodes[0].prompt).toContain('焦点：焦点保持在甲握入口门把的手上')
    const own = await call({ action: 'read', workRef: c.workRef }, caller('cinematography'))
    expect(own.content).toContain('# 本岗已保存创作')
    expect(own.content).toContain('停在握紧的手')
    expect(own.content).toContain('# 原文到表演及镜头的落实记录')
    expect(readWork(root, 'project-a', start.workRef).sources).toEqual({})
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })
  it('binds every native turn separately, supports concurrent scenes, and never chooses the latest', async () => {
    const first = await begin()
    const second = await call({ action: 'start', source: { path: 'script.md', startLine: 4, endLine: 4 }, sceneLabel: '后场' }, caller('director', 'turn-2'))
    expect(first.workRef).not.toBe(second.workRef)
    expect(boundWork(root, caller())).toBe(first.workRef)
    expect(boundWork(root, caller('director', 'turn-2'))).toBe(second.workRef)
    await expect(call({ action: 'submit', payload: acting() }, caller('acting', 'unbound'))).rejects.toThrow('没有固定制作引用')
    const read = await call({ action: 'read' }, caller('acting', 'unbound'))
    expect(read.works).toHaveLength(2)
    expect(boundWork(root, caller('acting', 'unbound'))).toBeUndefined()
    const late = await call({ action: 'read', workRef: first.workRef }, caller('acting', 'late'))
    expect(late.content).toContain('甲说')
    expect(late.content).not.toContain('后场')
  })
  it('shows exact-run live status beside old snapshots and prevents late director branches undoing delivery', async () => {
    await begin()
    const d = await call({ action: 'submit', payload: director() })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const c = await call({ action: 'submit', workRef: a.workRef, payload: photography() }, caller('cinematography'))
    const before = structuredClone(canvas)
    // A newer, unrelated scene must not be used as the current production.
    await call({ action: 'start', source: { path: 'script.md', startLine: 4, endLine: 4 } }, caller('director', 'other-scene'))
    const old = await call({ action: 'read', workRef: d.workRef }, caller('director', 'late'))
    expect(old.current).toMatchObject({ status: 'delivered', workRef: c.workRef, snapshotIsCurrent: false })
    expect(old.workRef).toBe(d.workRef)
    expect(boundWork(root, caller('director', 'late'))).toBe(d.workRef)
    const changed = director(); changed.contexts[0].air = '校对后的空气说明'
    const stale = await call({ action: 'submit', payload: changed }, caller('director', 'late'))
    expect(stale.status).toBe('stale_submission')
    expect(stale.current.status).toBe('delivered')
    expect(canvas).toEqual(before)
    const retry = await call({ action: 'submit', workRef: d.workRef, payload: director() }, caller('director', 'retry'))
    expect(retry.status).toBe('delivered')
    // Explicitly selecting the current handoff still allows a real creative revision.
    const revised = await call({ action: 'submit', workRef: c.workRef, payload: changed }, caller('director', 'revision'))
    expect(revised.status).toBe('waiting')
  })
  it('keeps source snapshots immutable and rejects invented quotes or escaping draft paths', async () => {
    const start = await begin()
    fs.writeFileSync(path.join(root, 'script.md'), '后来修改的原文')
    const draft = director()
    Object.assign(draft.handoff.analysis[0].source, { quote: '凭空添加的台词' })
    const rejected = await call({ action: 'submit', payload: draft })
    expect(rejected.status).toBe('needs_fields')
    expect(fs.existsSync(rejected.savedPath)).toBe(true)
    const d = await call({ action: 'submit', payload: director() })
    const source = await call({ action: 'read', workRef: d.workRef, view: 'source' }, caller('cinematography'))
    expect(source.content).toContain('你走吧')
    expect(source.content).not.toContain('后来修改')
    await expect(call({ action: 'submit', workRef: start.workRef, payloadPath: '../outside.json' })).rejects.toThrow('inside')
    const saved = readWork(root, 'project-a', d.workRef)
    fs.writeFileSync(path.join(root, saved.snapshotPath), '被替换的快照')
    const corrupted = await call({ action: 'submit', payload: director() })
    expect(corrupted.status).toBe('needs_fields')
    expect(fs.existsSync(corrupted.savedPath)).toBe(true)
  })
  it('accepts verbatim passages within a single-line pasted scene without inventing or expanding the quote', async () => {
    fs.writeFileSync(path.join(root, 'single.txt'), '夜内。甲说：“你走吧。”手仍握着门把。乙看向他的手。')
    await call({ action: 'start', source: { path: 'single.txt' } })
    const draft = director()
    Object.assign(draft.handoff.analysis[0].source, { startLine: 1, endLine: 1, quote: '甲说：“你走吧。”手仍握着门把。' })
    const result = await call({ action: 'submit', payload: draft })
    expect(result.status).toBe('waiting')
    expect(readWork(root, 'project-a', result.workRef).sources.director?.payload.handoff?.analysis?.[0].source.quote).toBe('甲说：“你走吧。”手仍握着门把。')
    Object.assign(draft.handoff.analysis[0].source, { quote: '甲说：“留下来。”' })
    expect((await call({ action: 'submit', payload: draft })).status).toBe('needs_fields')
  })
  it('rejects cross-project/tampered references and same-role late drafts', async () => {
    const start = await begin()
    const accepted = await call({ action: 'submit', payload: director() })
    const changed = director(); changed.shotBriefs[0].summary = '不同的剧情'
    const stale = await call({ action: 'submit', workRef: start.workRef, payload: changed }, caller('director', 'late'))
    expect(stale.status).toBe('stale_submission')
    await expect(call({ action: 'read', workRef: accepted.workRef }, { ...caller(), projectId: 'other' })).rejects.toThrow('其他项目')
    const file = path.join(root, '.oxlyc', 'crew-work', 'refs', `${accepted.workRef}.json`)
    fs.appendFileSync(file, ' ')
    await expect(call({ action: 'read', workRef: accepted.workRef })).rejects.toThrow('损坏')
  })
  it('uses complete draft files, deduplicates retried submissions, and creates the same start once per turn', async () => {
    const first = await begin(), again = await begin()
    expect(again.workRef).toBe(first.workRef)
    fs.writeFileSync(path.join(root, 'director.json'), JSON.stringify(director()))
    const d = await call({ action: 'submit', payloadPath: 'director.json' })
    const lateStart = await begin()
    expect(lateStart.workRef).toBe(d.workRef)
    expect(boundWork(root, caller())).toBe(d.workRef)
    const compressed = { ...caller(), sessionId: 'compressed-director-session' }
    bindWork(root, compressed, d.workRef) // Native compression hook inherits this exact turn's reference.
    const compressedStart = await begin(compressed)
    expect(compressedStart.workRef).toBe(d.workRef)
    expect(readWork(root, 'project-a', compressedStart.workRef).sources.director?.revision).toBe(1)
    const retry = await call({ action: 'submit', workRef: first.workRef, payloadPath: 'director.json' })
    expect(readWork(root, 'project-a', retry.workRef).sources.director?.revision).toBe(1)
    expect(readWork(root, 'project-a', d.workRef).sources.director?.payload).toEqual(readWork(root, 'project-a', retry.workRef).sources.director?.payload)
  })
  it('allocates omitted row identifiers while preserving the authored event and grouping choices', async () => {
    await begin()
    const full = director()
    const { id: _context, ...context } = full.contexts[0]
    const { id: _brief, contextId: _contextId, ...brief } = full.shotBriefs[0]
    const { parentShotIds: _parents, ...analysis } = full.handoff.analysis[0]
    const d = await call({ action: 'submit', payload: { contexts: [context], shotBriefs: [brief], handoff: { ...full.handoff, analysis: [{ ...analysis, parentShotIndexes: [1] }] } } })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: { events: [{ text: acting().events[0].text }] } }, caller('acting'))
    const { id: _shot, parentShotId: _parent, eventIds: _events, ...shot } = photography().shots[0]
    const eventId = readWork(root, 'project-a', a.workRef).sources.acting!.payload.events![0].id
    const c = await call({ action: 'submit', workRef: a.workRef, payload: { shots: [shot], groups: [{ shotIndexes: [1], performanceTimeline: [{ eventId, start: 0, end: 4 }] }] } }, caller('cinematography'))
    expect(c.status).toBe('delivered')
    const saved = readWork(root, 'project-a', c.workRef)
    const parent = saved.sources.director!.payload.parentShotIds![0]
    expect(saved.sources.acting!.payload.events![0].parentShotId).toBe(parent)
    expect(saved.sources.cinematography!.payload.shots![0].eventIds).toEqual([saved.sources.acting!.payload.events![0].id])
    expect(saved.sources.cinematography!.payload.groups![0].shotIds).toEqual([saved.sources.cinematography!.payload.shots![0].id])
    expect(c.analysis[0].performance[0].text).toBe(acting().events[0].text)
    const numbered = numberCreativePayload({ events: [{ text: '新事件' }, { id: 'event-1', text: '已有事件' }] }, 'acting', {})
    expect(numbered.events?.map(event => event.id)).toEqual(['event-2', 'event-1'])
  })
  it('isolates damaged and cross-project discovery entries and offers intact legacy work without rewriting it', async () => {
    await begin()
    const d = await call({ action: 'submit', payload: director() })
    const work = readWork(root, 'project-a', d.workRef)
    const cross = saveWork(root, { ...work, scope: { ...work.scope, projectId: 'other' } })
    const broken = 'a'.repeat(64)
    fs.writeFileSync(path.join(root, '.oxlyc/crew-work/refs', `${broken}.json`), '{')
    const stateDir = fs.readdirSync(path.join(root, '.oxlyc/crew-deliveries'))[0]
    const stateFile = path.join(root, '.oxlyc/crew-deliveries', stateDir, 'state.json')
    const before = fs.readFileSync(stateFile, 'utf8')
    const result = await call({ action: 'read' }, caller('director', 'next-turn'))
    expect(result.works.some((item: { workRef: string }) => item.workRef === d.workRef)).toBe(true)
    expect(result.unavailable).toEqual(expect.arrayContaining([cross, broken]))
    expect(result.legacy[0].workRef).toBeTruthy()
    expect(readWork(root, 'project-a', result.legacy[0].workRef).coverageVersion).toBe(1)
    expect(fs.readFileSync(stateFile, 'utf8')).toBe(before)
  })
  it('exposes the new tool without requiring identity fields and routes the native metadata intact', async () => {
    const messages: unknown[] = [], invoke = vi.fn(async () => ({ saved: true }))
    const protocol = createMcpProtocol({ send: message => messages.push(message), invoke, isAppOpen: () => true })
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const response = messages[0] as { result: { tools: { name: string; inputSchema: { required: string[] } }[] } }
    const tool = response.result.tools.find(t => t.name === 'oxlyc_crew_work')!
    expect(tool.inputSchema.required).toEqual(['action'])
    const args = { ...caller(), action: 'read' }
    await protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool.name, arguments: args } })
    expect(invoke).toHaveBeenCalledWith('crew.work', args)
  })
  it('keeps saved legacy work on its original format and owns the version for new work', async () => {
    const fresh = await begin()
    const original = readWork(root, 'project-a', fresh.workRef)
    const { templateVersion: _version, coverageVersion: _coverage, continuityVersion: _world, ...legacy } = original
    const legacyRef = saveWork(root, legacy)
    const d = await call({ action: 'submit', workRef: legacyRef, payload: { ...director(), templateVersion: 2, coverageVersion: 1 } })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const c = await call({ action: 'submit', workRef: a.workRef, payload: legacyPhotography() }, caller('cinematography'))
    expect(c.status).toBe('delivered')
    expect(readWork(root, 'project-a', c.workRef).sources.director?.payload.templateVersion).toBeUndefined()
    expect(readWork(root, 'project-a', c.workRef).coverageVersion).toBeUndefined()
    for (const source of Object.values(readWork(root, 'project-a', c.workRef).sources)) expect(source?.payload.coverageVersion).toBeUndefined()
    expect(canvas.nodes[0].prompt).toContain('镜头与景深 / Lens & Depth of Field')
    const next = await begin(caller('director', 'new-template-turn'))
    const result = await call({ action: 'submit', workRef: next.workRef, payload: { ...director(), templateVersion: 1, coverageVersion: 0 } }, caller('director', 'new-template-turn'))
    expect(readWork(root, 'project-a', result.workRef).sources.director?.payload.templateVersion).toBe(2)
    expect(readWork(root, 'project-a', result.workRef).sources.director?.payload.coverageVersion).toBe(1)
    const read = await call({ action: 'read', workRef: result.workRef }, caller('cinematography'))
    expect(read.content).toContain(CREW_EDITABLE_SOUND_POLICY)
    expect(read.content).toContain('逐字原台词')
    expect(read.content).toContain('收尾接戏只列相对本节点开场的实际变化')
    expect(read.content).toContain('performanceTimeline')
    expect(read.content).toContain('spatialContinuity')
  })
  it('cannot downgrade new coverage by omitting or forging the submitted version', async () => {
    const start = await begin()
    expect(readWork(root, 'project-a', start.workRef).coverageVersion).toBe(1)
    const d = await call({ action: 'submit', payload: { ...director(), coverageVersion: null } })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: { ...acting(), coverageVersion: 99 } }, caller('acting'))
    expect(readWork(root, 'project-a', a.workRef).sources.acting?.payload.coverageVersion).toBe(1)
    const rejected = await call({ action: 'submit', workRef: a.workRef, payload: { ...legacyPhotography(), coverageVersion: 0 } }, caller('cinematography'))
    expect(['needs_fields', 'waiting']).toContain(rejected.status)
    expect(rejected.issues.some(issue => /worldContinuity/.test(issue.path))).toBe(true)
    expect(canvas.nodes).toHaveLength(0)
    const accepted = await call({ action: 'submit', workRef: rejected.workRef, payload: photography() }, caller('cinematography'))
    expect(accepted.status).toBe('delivered')
    expect(readWork(root, 'project-a', accepted.workRef).sources.cinematography?.payload.coverageVersion).toBe(1)
  })
  it('keeps pre-coverage v2 work readable and deliverable without adding requirements', async () => {
    const start = await begin()
    const { coverageVersion: _coverage, continuityVersion: _world, ...originalV2 } = readWork(root, 'project-a', start.workRef)
    const oldRef = saveWork(root, originalV2)
    const oldView = await call({ action: 'read', workRef: oldRef }, caller('cinematography'))
    expect(oldView.content).not.toContain('performanceTimeline')
    expect(oldView.content).not.toContain('spatialContinuity')
    const d = await call({ action: 'submit', workRef: oldRef, payload: { ...director(), coverageVersion: 1 } })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const c = await call({ action: 'submit', workRef: a.workRef, payload: legacyPhotography() }, caller('cinematography'))
    expect(c.status).toBe('delivered')
    const saved = readWork(root, 'project-a', c.workRef)
    expect(saved.templateVersion).toBe(2)
    expect(saved.coverageVersion).toBeUndefined()
    expect(saved.sources.director?.payload.coverageVersion).toBeUndefined()
    const discovered = await call({ action: 'read' }, caller('director', 'discover-old'))
    expect(readWork(root, 'project-a', discovered.legacy[0].workRef).coverageVersion).toBeUndefined()
  })
  it('preserves the distinct pre-world coverage contract and rejects changing the contract through direct delivery', async () => {
    const started = await begin()
    const { continuityVersion: _world, ...old } = readWork(root, 'project-a', started.workRef)
    const oldRef = saveWork(root, old)
    const d = await call({ action: 'submit', workRef: oldRef, payload: { ...director(), continuityVersion: 1 } })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const historic = photography()
    const { worldContinuity: _newState, ...camera } = historic.shots[0]
    const c = await call({ action: 'submit', workRef: a.workRef, payload: {
      shots: [{ ...camera, opening: '甲站在门内，乙站在门外。' }], groups: historic.groups,
    } }, caller('cinematography'))
    expect(c.status).toBe('delivered')
    const saved = readWork(root, 'project-a', c.workRef)
    expect(saved.sources.cinematography?.payload.coverageVersion).toBe(1)
    expect(saved.sources.cinematography?.payload.continuityVersion).toBeUndefined()
    const newTurn = caller('director', 'next-production')
    await begin(newTurn)
    const current = await call({ action: 'submit', payload: director() }, newTurn)
    const bound = readWork(root, 'project-a', current.workRef)
    const original = bound.sources.director!
    const { continuityVersion: _bound, ...olderPayload } = original.payload
    const direct = await crewDelivery('submit', { ...bound.scope, ...original, payload: olderPayload }, gateway,
      scope => path.join(root, '.oxlyc/crew-deliveries', scopeKey(scope))) as WorkTestResponse
    expect(direct.status).toBe('needs_fields')
    expect(direct.issues.map(issue => issue.path)).toContain('payload.continuityVersion')
  })
  it('retains new coverage when saved deliveries are selected through legacy discovery', async () => {
    await begin()
    const d = await call({ action: 'submit', payload: director() })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const discovered = await call({ action: 'read' }, caller('director', 'discover-new'))
    const importedRef = discovered.legacy[0].workRef
    const imported = readWork(root, 'project-a', importedRef)
    expect(imported.scope).toEqual(readWork(root, 'project-a', a.workRef).scope)
    expect(imported.coverageVersion).toBe(1)
    expect(imported.continuityVersion).toBe(1)
    const rejected = await call({ action: 'submit', workRef: importedRef, payload: legacyPhotography() }, caller('cinematography'))
    expect(['needs_fields', 'waiting']).toContain(rejected.status)
    expect(rejected.issues.some(issue => /worldContinuity/.test(issue.path))).toBe(true)
    expect(canvas.nodes).toHaveLength(0)
    const accepted = await call({ action: 'submit', workRef: rejected.workRef, payload: photography() }, caller('cinematography'))
    expect(accepted.status).toBe('delivered')
    expect(readWork(root, 'project-a', accepted.workRef).coverageVersion).toBe(1)
  })
})
