import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crewWork } from './crewWork'
import { readWork, bindWork, boundWork, saveWork, type WorkCaller } from './crewWorkStore'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import type { ProjectGateway } from './gateway'
import type { CanvasSnapshot } from './canvasGraph'
import type { CrewRole } from './crewDeliveryContract'
import { createMcpProtocol } from './mcpProtocol'
import { numberCreativePayload } from './crewWorkPayload'
import { CREW_SOUND_POLICY } from '../shared/crewSoundPolicy'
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
const photography = () => ({
  shots: [{ id: '手', parentShotId: '门口', eventIds: ['握门把'], title: '甲握门把·手部特写', summary: '甲让乙离开，甲仍握着入口门把。', focus: '焦点保持在甲握入口门把的手上', cameraPosition: '入口内侧，镜头朝向甲的右手', opening: '甲站在入口门内，甲的右手握入口门把；乙站在入口门外注视甲的右手。', duration: 8, lens: '85mm，浅景深', framing: '手部特写', foreground: '门框', midground: '手', background: '虚化的乙', movement: '缓推至手后停止', endFraming: '停在握紧的手', sound: '甲画外说话，乙不开口', lighting: '门外柔光', lightingChange: '保持柔光稳定',
    spatialContinuity: { axisId: '门口两人关系', axisEnds: ['甲', '乙'], sideAnchors: { A: '入口东侧门框', B: '入口西侧墙面' }, allowedSides: ['A'], cameraSides: ['A'], eyelines: [{ character: '甲', target: '乙', screenDirection: 'notVisible' }, { character: '乙', target: '甲握门把的手', screenDirection: 'left' }] },
  }],
  groups: [{ id: '门口单元', shotIds: ['手'], initialState: '甲站在入口门内握门把；乙站在入口门外。', performanceTimeline: [{ eventId: '握门把', start: 0, end: 8 }] }],
})

const legacyPhotography = () => {
  const draft = photography()
  return {
    shots: draft.shots.map(({ spatialContinuity: _spatial, ...shot }) => shot),
    groups: draft.groups.map(({ performanceTimeline: _timeline, ...group }) => group),
  }
}

describe('creative-only work with immutable native task context', () => {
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
    expect(saved.sources.director?.payload.templateVersion).toBe(2)
    expect(saved.sources.acting?.payload.templateVersion).toBe(2)
    expect(saved.sources.cinematography?.payload.templateVersion).toBe(2)
    for (const role of ['director', 'acting', 'cinematography'] as const) expect(saved.sources[role]?.payload.coverageVersion).toBe(1)
    expect(canvas.nodes[0].prompt).toContain('运镜与焦点 / Camera Movement & Focus')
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
    const c = await call({ action: 'submit', workRef: a.workRef, payload: { shots: [shot], groups: [{ shotIndexes: [1], initialState: '甲站在入口门内握门把；乙站在入口门外。', performanceTimeline: [{ eventId, start: 0, end: 8 }] }] } }, caller('cinematography'))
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
    const { templateVersion: _version, coverageVersion: _coverage, ...legacy } = original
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
    expect(read.content).toContain(CREW_SOUND_POLICY)
    expect(read.content).toContain('sound（拟音、声画关系')
    expect(read.content).toContain('视频模型不读取其他生成组')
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
    expect(rejected.issues.some(issue => /performanceTimeline|spatialContinuity/.test(issue.path))).toBe(true)
    expect(canvas.nodes).toHaveLength(0)
    const accepted = await call({ action: 'submit', workRef: rejected.workRef, payload: photography() }, caller('cinematography'))
    expect(accepted.status).toBe('delivered')
    expect(readWork(root, 'project-a', accepted.workRef).sources.cinematography?.payload.coverageVersion).toBe(1)
  })
  it('keeps pre-coverage v2 work readable and deliverable without adding requirements', async () => {
    const start = await begin()
    const { coverageVersion: _coverage, ...originalV2 } = readWork(root, 'project-a', start.workRef)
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
  it('retains new coverage when saved deliveries are selected through legacy discovery', async () => {
    await begin()
    const d = await call({ action: 'submit', payload: director() })
    const a = await call({ action: 'submit', workRef: d.workRef, payload: acting() }, caller('acting'))
    const discovered = await call({ action: 'read' }, caller('director', 'discover-new'))
    const importedRef = discovered.legacy[0].workRef
    const imported = readWork(root, 'project-a', importedRef)
    expect(imported.scope).toEqual(readWork(root, 'project-a', a.workRef).scope)
    expect(imported.coverageVersion).toBe(1)
    const rejected = await call({ action: 'submit', workRef: importedRef, payload: legacyPhotography() }, caller('cinematography'))
    expect(['needs_fields', 'waiting']).toContain(rejected.status)
    expect(rejected.issues.some(issue => /performanceTimeline|spatialContinuity/.test(issue.path))).toBe(true)
    expect(canvas.nodes).toHaveLength(0)
    const accepted = await call({ action: 'submit', workRef: rejected.workRef, payload: photography() }, caller('cinematography'))
    expect(accepted.status).toBe('delivered')
    expect(readWork(root, 'project-a', accepted.workRef).coverageVersion).toBe(1)
  })
})
