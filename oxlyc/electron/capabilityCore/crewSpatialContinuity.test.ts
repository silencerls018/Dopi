import { describe, expect, it } from 'vitest'
import type { CrewPayload, Performance, Shot, Unit } from './crewDeliveryContract'
import { renderSpatialContinuity, validateCrewSpatialContinuity, validateSpatialContinuity, type SpatialContinuity } from './crewSpatialContinuity'

const spatial = (patch: Partial<SpatialContinuity> = {}): SpatialContinuity => ({
  axisId: '甲乙关系', axisEnds: ['甲', '乙'], sideAnchors: { A: '入口侧', B: '窗侧' },
  allowedSides: ['A'], cameraSides: ['A'],
  eyelines: [{ character: '甲', target: '乙', screenDirection: 'left' }, { character: '丙', target: '乙', screenDirection: 'left' }],
  ...patch,
})
const shot = (id: string, parentShotId: string, eventIds: string[], continuity?: SpatialContinuity): Shot => ({
  id, parentShotId, eventIds, duration: 4, lens: '长焦', framing: '甲的面部特写', foreground: '无', midground: '甲', background: '门框',
  movement: '固定观察', endFraming: '甲仍看向乙', sound: '乙在画外说话', lighting: '窗光', lightingChange: '窗光稳定',
  ...(continuity ? { spatialContinuity: continuity } : {}),
})
const director = {
  contexts: [{ id: 'C1' }, { id: 'C2' }],
  shotBriefs: [{ id: 'D1', contextId: 'C1' }, { id: 'D2', contextId: 'C1' }, { id: 'D3', contextId: 'C2' }],
} as CrewPayload
const events: Performance[] = [
  { id: 'E1', parentShotId: 'D1', text: '甲看向乙。' },
  { id: 'E2', parentShotId: 'D2', text: '乙走至桌边，甲随乙转身。' },
  { id: 'E3', parentShotId: 'D3', text: '甲站在另一房间。' },
]
const check = (shots: Shot[], required = false, groups?: Unit[]) => validateCrewSpatialContinuity(director, shots, events, required, groups)

describe('spatial continuity declarations', () => {
  it('accepts a three-person eyeline declaration without inventing opposing screen directions', () => {
    expect(validateSpatialContinuity(spatial(), 'spatial')).toEqual([])
    expect(check([shot('S1', 'D1', ['E1'], spatial())], true)).toEqual([])
  })

  it('keeps old deliveries readable and requires the fields only when requested', () => {
    expect(check([shot('S1', 'D1', ['E1'])])).toEqual([])
    expect(check([shot('S1', 'D1', ['E1'])], true)).toEqual([expect.objectContaining({ path: 'cinematography.shots.S1.spatialContinuity' })])
    expect(validateCrewSpatialContinuity(undefined, [shot('S1', 'D1', ['E1'])], [])).toEqual([])
  })

  it.each([null, 42, 'same', [], {}, { axisEnds: null, sideAnchors: [], cameraSides: 1, eyelines: [null], changeFromPrevious: [] }])('reports malformed input without throwing: %j', value => {
    expect(() => validateSpatialContinuity(value, 'spatial')).not.toThrow()
    expect(validateSpatialContinuity(value, 'spatial').length).toBeGreaterThan(0)
    expect(renderSpatialContinuity(value)).toBe('')
  })

  it('reports malformed crew inputs without throwing', () => {
    expect(validateCrewSpatialContinuity(undefined, null as unknown as Shot[], [])).toHaveLength(1)
    expect(() => validateCrewSpatialContinuity({ contexts: [null], shotBriefs: [null] } as unknown as CrewPayload,
      [null, { id: 'S1', spatialContinuity: spatial() }] as unknown as Shot[], [null] as unknown as Performance[])).not.toThrow()
  })

  it('rejects identical endpoints, ambiguous sides, invalid enums, and contradictory opening eyelines', () => {
    const value = { ...spatial(), axisEnds: ['甲', ' 甲 '], sideAnchors: { A: '入口侧', B: '入口侧' },
      allowedSides: ['A', 'A'], cameraSides: ['below'], eyelines: [{ character: '甲', target: '乙' }, { character: '甲', target: '丙' }] }
    const paths = validateSpatialContinuity(value, 'spatial').map(issue => issue.path)
    expect(paths).toEqual(expect.arrayContaining(['spatial.axisEnds', 'spatial.sideAnchors', 'spatial.allowedSides', 'spatial.cameraSides', 'spatial.eyelines[1]']))
  })

  it('rejects an actual side outside the declared permitted sides', () => {
    expect(validateSpatialContinuity(spatial({ cameraSides: ['B'] }), 'spatial')).toEqual([
      expect.objectContaining({ path: 'spatial.cameraSides[0]' }),
    ])
  })

  it('does not let a parent-shot or generation-group boundary hide an undeclared side change', () => {
    const rows = [shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], spatial({ allowedSides: ['B'], cameraSides: ['B'] }))]
    expect(check(rows)).toEqual([expect.objectContaining({ path: 'cinematography.shots.S2.spatialContinuity.changeFromPrevious' })])
  })

  it('requires a basis when selecting another relationship axis in the same context', () => {
    const rows = [shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], spatial({ axisId: '乙丙关系', axisEnds: ['乙', '丙'] }))]
    expect(check(rows).some(issue => issue.message.includes('换用了关系轴'))).toBe(true)
    Object.assign(rows[1], { spatialContinuity: spatial({ axisId: '乙丙关系', axisEnds: ['乙', '丙'],
      changeFromPrevious: { kind: 'axisChange', basis: '乙在桌边转向丙，镜头以桌边三人关系过渡。', eventIds: ['E2'] } }) })
    expect(check(rows)).toEqual([])
  })

  it('detects mid-path crossing even when a camera returns to its opening side', () => {
    const value = spatial({ allowedSides: ['A', 'B', 'onAxis'], cameraSides: ['A', 'onAxis', 'B', 'A'] })
    expect(check([shot('S1', 'D1', ['E1'], value)]).some(issue => issue.message.includes('本镜机位路径'))).toBe(true)
    value.changeFromPrevious = { kind: 'cameraCrossing', basis: '摄影机连续经过轴线上，显露桌边关系后回到入口侧。' }
    expect(check([shot('S1', 'D1', ['E1'], value)])).toEqual([])
  })

  it('allows one authored basis to explain a combined axis and camera-side transition', () => {
    const value = spatial({ axisId: '乙丙关系', axisEnds: ['乙', '丙'], allowedSides: ['A', 'B'], cameraSides: ['A', 'B'],
      changeFromPrevious: { kind: 'axisChange', basis: '摄影机连续绕过桌角，在画面中重建乙丙关系，转至窗侧。' } })
    expect(check([shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], value)])).toEqual([])
  })

  it('keeps the meaning of each axis id stable within its director context', () => {
    const rows = [shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], spatial({ sideAnchors: { A: '窗侧', B: '入口侧' } }))]
    expect(check(rows).some(issue => issue.path.endsWith('.axisId'))).toBe(true)
    Object.assign(rows[1], { spatialContinuity: spatial({ axisEnds: ['乙', '甲'] }) })
    expect(check(rows).some(issue => issue.path.endsWith('.axisId'))).toBe(true)
  })

  it('does not require an adjacent-shot basis after an actual context change', () => {
    const rows = [shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D3', ['E3'], spatial({ sideAnchors: { A: '柜侧', B: '楼梯侧' }, allowedSides: ['B'], cameraSides: ['B'] }))]
    expect(check(rows)).toEqual([])
  })

  it('rejects newContext as a same-context bypass, even after a legacy shot without metadata', () => {
    const value = spatial({ changeFromPrevious: { kind: 'newContext', basis: '切到另一组。' } })
    expect(check([shot('S1', 'D1', ['E1']), shot('S2', 'D2', ['E2'], value)]).some(issue => issue.message.includes('不能用 newContext'))).toBe(true)
  })

  it('does not treat a new-context label as a basis for crossing within the first shot', () => {
    const value = spatial({ allowedSides: ['A', 'B'], cameraSides: ['A', 'B'], changeFromPrevious: { kind: 'newContext', basis: '来到另一房间。' } })
    expect(check([shot('S1', 'D3', ['E3'], value)]).some(issue => issue.message.includes('本镜机位路径'))).toBe(true)
  })

  it.each(['missing', 'E2', 'E3'])('rejects nonexistent, future, or other-context performance as change evidence: %s', id => {
    const value = spatial({ changeFromPrevious: { kind: 'blockingChange', basis: '人物调度建立这一观察侧。', eventIds: [id] } })
    const rows = [shot('S1', 'D1', ['E1'], value), shot('S2', 'D2', ['E2'], spatial()), shot('S3', 'D3', ['E3'], spatial())]
    expect(check(rows).some(issue => issue.path.endsWith('.changeFromPrevious.eventIds'))).toBe(true)
  })

  it('accepts formal current or earlier same-context performance evidence', () => {
    const value = spatial({ allowedSides: ['B'], cameraSides: ['B'], changeFromPrevious: { kind: 'blockingChange', basis: '乙走至桌边形成新的调度关系，镜头接到窗侧。', eventIds: ['E1', 'E2'] } })
    expect(check([shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], value)])).toEqual([])
  })

  it('does not bridge a missing legacy declaration with invented spatial continuity', () => {
    expect(check([shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D1', []), shot('S3', 'D2', ['E2'], spatial({ allowedSides: ['B'], cameraSides: ['B'] }))])).toEqual([])
  })

  it('allows an explicit environment-only shot to omit an inapplicable relationship axis', () => {
    const environment = { ...shot('S1', 'D1', []), environmentOnly: true }
    expect(check([environment], true)).toEqual([])
    expect(check([{ ...environment, spatialContinuity: spatial({ cameraSides: ['B'] }) }], true).some(issue => issue.path.endsWith('.cameraSides[0]'))).toBe(true)
  })

  it('keeps the preceding relationship axis across same-context environment inserts', () => {
    const rows = [shot('S1', 'D1', ['E1'], spatial()), { ...shot('S2', 'D1', []), environmentOnly: true },
      shot('S3', 'D2', ['E2'], spatial({ allowedSides: ['B'], cameraSides: ['B'] }))]
    expect(check(rows, true).some(issue => issue.path.endsWith('.changeFromPrevious'))).toBe(true)
  })

  it('allows a real context change through an environment establishment shot', () => {
    const rows = [shot('S1', 'D1', ['E1'], spatial()), { ...shot('S2', 'D3', []), environmentOnly: true },
      shot('S3', 'D3', ['E3'], spatial({ allowedSides: ['B'], cameraSides: ['B'] }))]
    expect(check(rows, true)).toEqual([])
  })

  it('accepts an event that actually begins before its later nominal owner shot', () => {
    const value = spatial({ changeFromPrevious: { kind: 'blockingChange', basis: '乙开始在桌边转身，镜头承接此状态。', eventIds: ['E2'] } })
    const rows = [shot('S1', 'D1', ['E1'], value), shot('S2', 'D2', ['E2'], spatial())]
    const groups: Unit[] = [{ id: 'G1', shotIds: ['S1', 'S2'], performanceTimeline: [{ eventId: 'E1', start: 0, end: 4 }, { eventId: 'E2', start: 0, end: 8 }] }]
    expect(check(rows, true, groups)).toEqual([])
  })

  it('rejects an event owned by the current shot when its actual start is after a cut-in change', () => {
    const value = spatial({ changeFromPrevious: { kind: 'blockingChange', basis: '甲看向乙后形成当前关系。', eventIds: ['E1'] } })
    const rows = [shot('S1', 'D1', ['E1'], value)]
    const groups: Unit[] = [{ id: 'G1', shotIds: ['S1'], performanceTimeline: [{ eventId: 'E1', start: 2, end: 4 }] }]
    expect(check(rows, true, groups).some(issue => issue.path.endsWith('.changeFromPrevious.eventIds'))).toBe(true)
  })

  it('allows a later trigger for an in-shot-only crossing but uses cut-in timing for combined changes', () => {
    const value = spatial({ allowedSides: ['A', 'B'], cameraSides: ['A', 'B'],
      changeFromPrevious: { kind: 'blockingChange', basis: '乙开始移动时机位连续经过轴线。', eventIds: ['E2'] } })
    const rows = [shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], value)]
    const groups: Unit[] = [{ id: 'G1', shotIds: ['S1', 'S2'], performanceTimeline: [{ eventId: 'E1', start: 0, end: 4 }, { eventId: 'E2', start: 6, end: 8 }] }]
    expect(check(rows, true, groups)).toEqual([])
    value.cameraSides = ['B', 'A']
    expect(check(rows, true, groups).some(issue => issue.path.endsWith('.changeFromPrevious.eventIds'))).toBe(true)
  })

  it('uses group offsets for evidence across generation groups and retains legacy ownership fallback', () => {
    const value = spatial({ allowedSides: ['B'], cameraSides: ['B'], changeFromPrevious: { kind: 'blockingChange', basis: '甲已转向乙，承接这一关系。', eventIds: ['E1'] } })
    const rows = [shot('S1', 'D1', ['E1'], spatial()), shot('S2', 'D2', ['E2'], value)]
    const groups: Unit[] = [{ id: 'G1', shotIds: ['S1'], performanceTimeline: [{ eventId: 'E1', start: 0, end: 4 }] },
      { id: 'G2', shotIds: ['S2'], performanceTimeline: [{ eventId: 'E2', start: 0, end: 4 }] }]
    expect(check(rows, true, groups)).toEqual([])
    expect(check(rows, false, groups.map(({ performanceTimeline: _unused, ...group }) => group))).toEqual([])
    value.changeFromPrevious!.eventIds = ['E2']
    expect(check(rows, true, groups)).toEqual([])
    groups[1].performanceTimeline![0].start = 1
    expect(check(rows, true, groups).some(issue => issue.path.endsWith('.changeFromPrevious.eventIds'))).toBe(true)
  })

  it('does not fall back to nominal ownership when an explicit timeline omits an event', () => {
    const value = spatial({ changeFromPrevious: { kind: 'blockingChange', basis: '甲转向乙。', eventIds: ['E1'] } })
    const rows = [shot('S1', 'D1', ['E1'], value)]
    expect(check(rows, true, [{ id: 'G1', shotIds: ['S1'], performanceTimeline: [] }]).some(issue => issue.path.endsWith('.changeFromPrevious.eventIds'))).toBe(true)
  })

  it('renders useful directions and authored basis without internal identifiers or verification claims', () => {
    const value = spatial({ axisId: 'INTERNAL_AXIS_42', changeFromPrevious: { kind: 'blockingChange', basis: '乙已走至桌边。', eventIds: ['INTERNAL_EVENT_9'] } })
    const rendered = renderSpatialContinuity(value)
    expect(rendered).toContain('关系轴：甲—乙')
    expect(rendered).toContain('允许观察侧：入口侧')
    expect(rendered).toContain('丙看向乙（朝画面左）')
    expect(rendered).toContain('空间变化依据：乙已走至桌边。')
    expect(rendered).not.toMatch(/INTERNAL|通过|验证|axisId|eventIds/)
    expect(renderSpatialContinuity(undefined)).toBe('')
  })
})
