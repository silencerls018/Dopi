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

describe('continuous dialogue through crew assembly and delivery', () => {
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
