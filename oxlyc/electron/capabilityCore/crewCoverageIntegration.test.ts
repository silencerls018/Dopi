import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { composeCrewPrompts, type CrewSources } from './crewPromptComposer'
import { validateSubmission, type Shot, type Submission } from './crewDeliveryContract'
import { numberCreativePayload } from './crewWorkPayload'
import { crewDelivery } from './crewDelivery'
import { readState, type CrewState } from './crewDeliveryStore'
import type { CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { parseSwsPromptLayout } from '../kanban/swsPromptLayout'
import { renderClosingChanges, renderWorldState } from './crewWorldPresentation'
import type { WorldState } from './crewWorldContinuity'

const dialogue = '这些年我一直在找那份记录，直到今天才知道，真正保管它的人从来没有离开这座房子。请你们仔细想想，最后一次看见蓝色文件夹，究竟是在什么时候。'
function sources(): CrewSources {
  const shared = { templateVersion: 2 as const, coverageVersion: 1 as const, planVersion: 'P1' }
  const shots: Shot[] = ['甲', '乙', '丙', '甲'].map((name, index) => ({
    id: `S${index}`, parentShotId: 'P', eventIds: index < 3 ? [`E${index}`] : [], duration: 6,
    title: `${name}近景`, summary: `${name}在木桌旁。`, opening: `${name}坐在木桌旁。`,
    cameraPosition: '机位位于木桌门侧', framing: `${name}近景`, lens: '长焦', focus: `${name}清晰`,
    foreground: '木桌边缘', midground: name, background: '窗户', movement: '手持摄影（Handheld cinematography）；保持构图。',
    endFraming: `${name}近景`, sound: name === '甲' ? '甲同期说话，风声持续。' : `甲画外连续说话，${name}不开口。`,
    lighting: '窗光', lightingChange: '保持窗光', spatialContinuity: {
      axisId: 'AB', axisEnds: ['甲', '乙'], sideAnchors: { A: '门侧', B: '窗侧' }, allowedSides: ['A'], cameraSides: ['A'],
      eyelines: [{ character: name, target: name === '甲' ? '乙' : '甲' }],
    },
  }))
  return {
    director: { role: 'director', revision: 1, payload: { ...shared, parentShotIds: ['P'],
      contexts: [{ id: 'room', title: '三人谈话', air: '清透', ambience: '风声', positions: '甲乙隔桌相对，丙坐桌端', axis: '甲乙关系轴，机位门侧', eyelines: '乙丙看甲，甲看乙', references: [{ name: '旧屋', category: 'scene', description: '木桌两侧分别是门和窗。' }] }],
      shotBriefs: [{ id: 'P', contextId: 'room', summary: '甲说明发现，乙丙听后反应。' }],
    } },
    acting: { role: 'acting', revision: 1, payload: { ...shared, events: [
      { id: 'E0', parentShotId: 'P', text: `甲保持原有坐姿，平静地说：“${dialogue}”`, estSeconds: 24 },
      { id: 'E1', parentShotId: 'P', text: '乙听到甲揭示发现后，手指逐渐收紧，不开口。', estSeconds: 6 },
      { id: 'E2', parentShotId: 'P', text: '丙听到甲谈及保管人后移开视线，不开口。', estSeconds: 3 },
    ] } },
    cinematography: { role: 'cinematography', revision: 1, payload: { ...shared, actingRevision: 1, shots, groups: [{ id: 'G', shotIds: shots.map(shot => shot.id), initialState: '甲乙隔桌相对，丙坐桌端。', performanceTimeline: [
      { eventId: 'E0', start: 0, end: 24 },
      { eventId: 'E1', start: 4, end: 10, trigger: { eventId: 'E0', at: 4, cue: '直到今天才知道' } },
      { eventId: 'E2', start: 13, end: 16, trigger: { eventId: 'E0', at: 13, cue: '真正保管它的人' } },
    ] }] } },
  }
}
const allIssues = (records: CrewSources) => {
  const result = composeCrewPrompts(records)
  return [...Object.values(records).flatMap(validateSubmission), ...result.issues, ...result.units.flatMap(unit => unit.issues)]
}

function continuousScene() {
  const records = sources()
  for (const submission of Object.values(records)) submission.payload.continuityVersion = 1
  const dp = records.cinematography!.payload
  const events = records.acting!.payload.events!.slice(0, 1)
  records.acting!.payload.events = events
  const full = events[0].text, cut = full.indexOf('请你们')
  const shots = dp.shots!.slice(0, 2)
  dp.shots = shots
  const initial: WorldState = {
    scene: '旧屋', anchors: [{ name: '木桌', location: '门与窗之间' }],
    characters: ['甲', '乙'].map((name, i) => ({ name, appearance: '灰外套', anchor: '木桌',
      position: i ? '桌子靠门一侧' : '桌子靠窗一侧', posture: '端坐', bodyFacing: '桌面', faceFacing: i ? '甲' : '乙',
      gazeTarget: i ? '甲' : '乙', expression: '神情平静', actionPhase: i ? '听着' : '开口前吸气', contact: i ? '双手放在膝上' : '右手握着杯柄' })),
    props: [{ name: '瓷杯', anchor: '木桌', position: '桌面窗侧边缘', state: '杯口向上，甲握柄' }],
    lighting: '窗光', environment: '空气清透', sound: '风声持续', dialoguePhase: '甲准备开口',
  }
  const boundary = structuredClone(initial)
  boundary.characters[0].actionPhase = '右手缓缓转动杯柄，动作进行到一半'
  boundary.dialoguePhase = '甲保持原声速，正在向两人提问'
  const end = structuredClone(boundary)
  end.dialoguePhase = '甲问完，乙仍看着甲'
  shots.forEach((shot, i) => {
    delete shot.opening
    shot.duration = 16
    shot.continuousTake = { kind: 'user', basis: '用户要求此场保留两个16秒长镜，按提问处交接。' }
    shot.eventIds = i ? [] : [events[0].id]
    shot.worldContinuity = i ? { end } : { initial, end: boundary }
  })
  dp.groups = shots.map((shot, i) => ({ id: 'G' + i, shotIds: [shot.id], performanceTimeline: [{
    eventId: events[0].id, start: 0, end: 16, segmentText: i ? full.slice(cut) : full.slice(0, cut),
  }] }))
  return {records, boundary, end, full, cut}
}

describe('continuous dialogue through crew assembly and delivery', () => {
  it('carries the previous voice out and the next voice in across a silent reaction without adding time', () => {
    const { records } = continuousScene()
    const dp = records.cinematography!.payload
    const [speaker, listener] = dp.shots!
    const initial = speaker.worldContinuity!.initial!
    initial.characters.push({ ...initial.characters[1], name: '丙', position: '桌子北端' })
    const lines = ['甲说：“名单上有你的名字，签收时间就在今天。”', '乙听到消息，双手收紧。', '丙说：“我签的字。”']
    records.acting!.payload.events = lines.map((text, i) => ({ id: 'E' + i, parentShotId: 'P', text }))
    dp.shots = [speaker, listener, { ...listener, id: 'S2', title: '丙近景', framing: '丙近景', midground: '丙',
      spatialContinuity: { ...listener.spatialContinuity!, eyelines: [{ character: '丙', target: '甲' }] } }]
    dp.shots.forEach((shot, i) => {
      delete shot.continuousTake
      shot.duration = 3
      shot.eventIds = ['E' + i]
      shot.sound = ['甲同期说话。', '甲画外续说到第5秒，丙画外接话，乙不开口。', '丙接续发声，口型同步。'][i]
      const end = structuredClone(initial)
      end.dialoguePhase = ['甲正在说话', '丙已经开口', '丙说完'][i]
      if (i > 0) end.characters[1].actionPhase = '双手收紧'
      shot.worldContinuity = i ? { end } : { initial, end }
    })
    dp.groups = [{ id: 'G', shotIds: dp.shots.map(s => s.id), performanceTimeline: [
      { eventId: 'E0', start: 0, end: 5 },
      { eventId: 'E1', start: 3, end: 6, trigger: { eventId: 'E0', at: 3, cue: '你的名字' } },
      { eventId: 'E2', start: 5, end: 9 },
    ] }]
    expect(allIssues(records)).toEqual([])
    const [unit] = composeCrewPrompts(records).units
    expect(unit.duration).toBe(9)
    for (const phrase of ['你的名字', '我签的字', '跨镜 0–5秒', '跨镜 5–9秒', '乙不开口']) {
      expect(unit.prompt.split(phrase)).toHaveLength(2)
    }
  })

  it('checks long pictures including sound-only continuations while preserving solo shots, inserts and authored exceptions', () => {
    const { records } = continuousScene()
    const camera = records.cinematography!
    const [shot, continuation] = camera.payload.shots!
    delete shot.continuousTake
    delete continuation.continuousTake
    expect(validateSubmission(camera).map(i => i.path)).toEqual(['payload.shots[0].duration', 'payload.shots[1].duration'])
    shot.duration = 4
    continuation.continuousTake = { kind: 'reaction', basis: '   ' }
    expect(validateSubmission(camera).map(i => i.path)).toEqual(['payload.shots[1].duration'])
    continuation.continuousTake = { kind: 'reaction', basis: '乙从等待回答到认出笔迹的变化必须连续可见。' }
    expect(validateSubmission(camera)).toEqual([])
    delete continuation.continuousTake
    continuation.environmentOnly = true
    expect(validateSubmission(camera)).toEqual([])
    delete continuation.environmentOnly
    delete continuation.spatialContinuity
    for (const state of [shot.worldContinuity!.initial!, shot.worldContinuity!.end, continuation.worldContinuity!.end]) {
      state.characters = state.characters.slice(0, 1)
    }
    expect(validateSubmission(camera)).toEqual([])
  })

  it('keeps the spatial checks internal while projecting the actual camera move and acting into world-state nodes', () => {
    const { records } = continuousScene()
    const second = records.cinematography!.payload.shots![1]
    const spatial = second.spatialContinuity!
    spatial.allowedSides = ['A', 'onAxis', 'B']
    spatial.cameraSides = ['A', 'onAxis', 'B']
    spatial.changeFromPrevious = {kind: 'cameraCrossing', basis: '机位依托木桌中线完成连续过渡'}
    second.cameraPosition = '摄影机在木桌靠门一侧，与乙视线等高'
    second.movement = '乙转眼看甲时，摄影机沿桌沿绕到窗侧。'
    second.framing = '乙的侧脸占画面右侧，甲的肩膀留在左前景。'
    const result = composeCrewPrompts(records)
    expect([...result.issues, ...result.units.flatMap(unit => unit.issues)]).toEqual([])
    for (const unit of result.units) {
      expect(unit.prompt).not.toMatch(/空间衔接对照|关系轴：|两侧锚点：|允许观察侧：|机位路径：|起幅视线：|空间变化依据：/u)
      expect(parseSwsPromptLayout(unit.prompt)?.layoutVersion).toBe(5)
    }
    const prompt = result.units[1].prompt
    expect(prompt).not.toContain(spatial.changeFromPrevious.basis)
    for (const field of [second.cameraPosition, second.movement, second.framing, '视线：甲']) expect(prompt).toContain(field)
    expect(second.spatialContinuity).toBe(spatial)
    const legacy = composeCrewPrompts(sources())
    expect(legacy.units[0].prompt).toContain('空间衔接对照')
    expect(parseSwsPromptLayout(legacy.units[0].prompt)?.layoutVersion).toBe(2)
    spatial.eyelines[0].target = '不相干的目标'
    spatial.allowedSides = ['A']
    const rejected = allIssues(records)
    expect(rejected.some(issue => issue.path.includes('spatialContinuity.eyelines'))).toBe(true)
    expect(rejected.some(issue => issue.path.includes('spatialContinuity.cameraSides'))).toBe(true)
  })
  it('carries an offscreen actor, a prop and mid-sentence performance through a camera cut between two canvas nodes', async () => {
    const {records, boundary, end, full, cut} = continuousScene()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-node-continuity-'))
    const scope = { projectId: 'project', sceneId: 'room', runId: 'dialogue' }
    let canvas: CanvasSnapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityCanvasId: 'scene' }
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(canvas), apply: async next => { canvas = structuredClone(next) },
      confirmPlan: async () => true, confirmSpend: vi.fn(async () => { throw new Error('No generation') }) }
    try {
      for (const submission of Object.values(records)) await crewDelivery('submit', { ...scope, ...submission }, gateway, () => dir)
      const state = readState(dir, scope)
      expect(state.issues).toEqual([])
      expect(state.status).toBe('delivered')
      const [first, second] = canvas.nodes
      const initial = records.cinematography!.payload.shots![0].worldContinuity!.initial!
      expect(parseSwsPromptLayout(first.prompt!)?.sections.at(-1)?.body).toBe(renderClosingChanges(initial, boundary))
      expect(second.prompt).toContain(renderWorldState(boundary))
      expect(second.meta?.crewContinuity).toEqual({ sequence: 2, previousNodeId: first.id })
      expect(first.prompt).toContain(full.slice(0, cut))
      expect(first.prompt).not.toContain(full.slice(cut))
      expect(second.prompt).toContain(full.slice(cut))
      expect(second.prompt).not.toContain(full.slice(0, cut))
      expect(parseSwsPromptLayout(second.prompt!)?.timing).toHaveLength(1)
      first.prompt = '用户调整了甲的位置'
      const oldSecond = second.prompt
      end.dialoguePhase = '甲说完后呼气'
      const changed = await crewDelivery('submit', { ...scope, ...records.cinematography, revision: 2 }, gateway, () => dir) as CrewState
      expect(changed.status).toBe('waiting')
      expect(changed.issues.some(issue => issue.path === 'units.G1.continuity')).toBe(true)
      expect(canvas.nodes[1].prompt).toBe(oldSecond)
      expect(gateway.confirmSpend).not.toHaveBeenCalled()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
  it('reorders managed titles and predecessor links, retires only after a complete revision, and revives saved groups', async () => {
    const {records} = continuousScene()
    const scope = { projectId: 'project', sceneId: 'room', runId: 'regroup' }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-regroup-'))
    let canvas: CanvasSnapshot = { nodes: [], edges: [], capabilityCanvasId: 'scene' }
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(canvas), apply: async next => {canvas = structuredClone(next)},
      confirmPlan: async () => true, confirmSpend: vi.fn(async () => {throw new Error('No generation')}) }
    const node = (id: string) => canvas.nodes.find(item => item.meta?.crewItemId === 'unit:' + id)!
    const dp = records.cinematography!
    const revise = (revision: number, ids: string[]) => {
      dp.payload.groups!.forEach((group, index) => {group.id = ids[index]})
      return crewDelivery('submit', {...scope, ...dp, revision}, gateway, () => dir) as Promise<CrewState>
    }
    try {
      for (const submission of Object.values(records)) await crewDelivery('submit', {...scope, ...submission}, gateway, () => dir)
      const firstId = node('G0').id, secondId = node('G1').id
      expect(node('G0').meta?.crewManagedTitle).toBe(node('G0').title)
      node('G0').title = '我保留的台词反应'
      delete node('G1').meta!.crewManagedTitle // migrate an existing machine-numbered node
      expect((await revise(2, ['G1','G0'])).status).toBe('delivered')
      expect(node('G1').title).toMatch(/^第01段 · /u)
      expect(node('G0').title).toBe('我保留的台词反应')
      expect(node('G0').meta?.crewContinuity).toEqual({sequence: 2, previousNodeId:secondId})
      const authored = node('G1').prompt
      node('G1').prompt = '保留手改'
      expect((await revise(3, ['G1','new-b'])).status).toBe('waiting')
      expect(node('G0').meta?.crewSuperseded).toBeUndefined()
      const protectedNode = structuredClone(node('G1'))
      const partial = await revise(4, ['new-a','new-b'])
      expect(partial.status).toBe('waiting')
      expect(partial.issues.some(issue => issue.path === 'unit:G1' && issue.message.includes('已替换'))).toBe(true)
      expect(node('G1')).toEqual(protectedNode)
      expect(node('G0').meta?.crewSuperseded).toBe(true)
      expect(node('G0').title).toBe('我保留的台词反应')
      expect(node('G0').meta?.crewContinuity).toBeUndefined()
      node('G1').prompt = authored
      const archivedPrompt = node('G1').prompt
      expect((await crewDelivery('retry', scope, gateway, () => dir) as CrewState).status).toBe('delivered')
      expect(node('G1').title).toMatch(/^已替换 · 第01段/u)
      expect(node('G1').prompt).toBe(archivedPrompt)
      expect(node('G1').meta?.crewContinuity).toBeUndefined()
      expect((await revise(5, ['G0','G1'])).status).toBe('delivered')
      expect(canvas.nodes).toHaveLength(4)
      expect(node('G1').id).toBe(secondId)
      expect(node('G1').title).toMatch(/^第02段 · /u)
      expect(node('G1').meta?.crewSuperseded).toBeUndefined()
      expect(node('G1').meta?.crewContinuity).toEqual({sequence: 2, previousNodeId:firstId})
      expect(node('G0').title).toBe('我保留的台词反应')
      expect(node('new-a').meta?.crewSuperseded).toBe(true)
      expect(node('new-b').meta?.crewSuperseded).toBe(true)
      node('G0').title = '第01段 · 自定义摄影'
      const ambiguous = await revise(6, ['new-a','new-b'])
      expect(ambiguous.status).toBe('waiting')
      expect(ambiguous.issues.some(issue => issue.path === 'unit:G0' && issue.message.includes('旧段号'))).toBe(true)
      expect(node('G0').title).toBe('第01段 · 自定义摄影')
    } finally { fs.rmSync(dir, {recursive:true, force:true}) }
  })
  it('keeps 24-second speech once above four visual shots and preserves overlapping reactions and a return without new action', () => {
    const records = sources(), before = structuredClone(records)
    expect(allIssues(records)).toEqual([])
    const unit = composeCrewPrompts(records).units[0]
    expect(unit.duration).toBe(24)
    expect(unit.prompt.split(dialogue)).toHaveLength(2)
    expect(unit.prompt.indexOf(dialogue)).toBeLessThan(unit.prompt.indexOf('镜头01 / Shot 01'))
    expect(unit.prompt).toContain('0s–24s')
    expect(unit.prompt).toContain('4s–10s')
    expect(unit.prompt).toContain('18s–24s')
    expect(unit.prompt.slice(unit.prompt.indexOf('镜头01 / Shot 01'))).not.toContain(dialogue)
    expect(unit.prompt).not.toContain('eventId')
    expect(parseSwsPromptLayout(unit.prompt)?.timing).toHaveLength(4)
    expect(records).toEqual(before)
  })

  it('blocks early reactions and silent compression without treating parallel events as serial time', () => {
    const records = sources(), timeline = records.cinematography!.payload.groups![0].performanceTimeline!
    timeline[1].start = 3
    expect(allIssues(records).some(issue => issue.message.includes('反应不能早于'))).toBe(true)
    timeline[1].start = 4; timeline[0].end = 23
    expect(allIssues(records).some(issue => issue.path.endsWith('timingBasis'))).toBe(true)
  })

  it('rejects a new production omitting either timing or spatial declarations', () => {
    const records = sources()
    delete records.cinematography!.payload.groups![0].performanceTimeline
    delete records.cinematography!.payload.shots![1].spatialContinuity
    const issues = allIssues(records)
    expect(issues.some(issue => issue.path.endsWith('performanceTimeline'))).toBe(true)
    expect(issues.some(issue => issue.path.endsWith('spatialContinuity'))).toBe(true)
  })

  it('does not let a spatial note repeat the exact dialogue', () => {
    const records = sources()
    records.cinematography!.payload.shots![0].spatialContinuity!.changeFromPrevious = { kind: 'blockingChange', basis: dialogue }
    expect(allIssues(records).some(issue => issue.path.endsWith('spatialContinuity') && issue.message.includes('重复'))).toBe(true)
  })

  it('does not authorize an empty shot in an unscheduled group using another group timeline', () => {
    const records = sources(), dp = records.cinematography!.payload
    delete dp.coverageVersion
    dp.groups = [dp.groups![0], { id: 'other', shotIds: ['empty'] }]
    dp.shots!.push({ ...dp.shots![3], id: 'empty', eventIds: [] })
    expect(validateSubmission(records.cinematography).some(issue => issue.path.endsWith('eventIds'))).toBe(true)
  })

  it('requires v2 for new fields and preserves original speech even in an invalid legacy preview', () => {
    const records = sources()
    for (const submission of Object.values(records)) { delete submission.payload.templateVersion; delete submission.payload.coverageVersion }
    expect(validateSubmission(records.cinematography).some(issue => issue.path.endsWith('performanceTimeline'))).toBe(true)
    expect(composeCrewPrompts(records).units[0].prompt.split(dialogue)).toHaveLength(2)
  })

  it('can number an environment-only continuation when the director has exactly one parent', () => {
    const records = sources()
    const result = numberCreativePayload({ shots: [{ eventIds: [], environmentOnly: true }] }, 'cinematography', records)
    expect(result.shots![0].parentShotId).toBe('P')
  })

  it('delivers the new prompt without generation and prevents downgrade through the lower-level API', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-coverage-'))
    const scope = { projectId: 'coverage-project', sceneId: 'three-person', runId: 'one-run' }
    let canvas: CanvasSnapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [], capabilityCanvasId: 'canvas' }
    const gateway: ProjectGateway = { readDoc: vi.fn(async () => structuredClone(canvas)), apply: vi.fn(async next => { canvas = structuredClone(next) }), confirmPlan: vi.fn(async () => true), confirmSpend: vi.fn(async () => { throw new Error('No generation') }) }
    try {
      const records = sources()
      let state!: CrewState
      for (const submission of Object.values(records)) state = await crewDelivery('submit', { ...scope, ...submission }, gateway, () => dir) as CrewState
      expect(state.status).toBe('delivered')
      expect(canvas.nodes).toHaveLength(1)
      expect(canvas.nodes[0].prompt?.split(dialogue)).toHaveLength(2)
      for (const role of ['director', 'acting', 'cinematography'] as const) {
        const submission = structuredClone(records[role]!) as Submission
        submission.revision = 2; delete submission.payload.coverageVersion
        const result = await crewDelivery('submit', { ...scope, ...submission }, gateway, () => dir) as CrewState
        expect(result.status).toBe('needs_fields')
        expect(result.issues.some(issue => issue.path === 'payload.coverageVersion')).toBe(true)
        expect(readState(dir, scope).sources[role]?.payload.coverageVersion).toBe(1)
      }
      expect(gateway.confirmSpend).not.toHaveBeenCalled()
    } finally {
      // The test created this exact directory; never remove a project or workspace.
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
