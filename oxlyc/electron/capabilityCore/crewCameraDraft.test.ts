import { describe, expect, it } from 'vitest'
import { expandCameraDraft } from './crewCameraDraft'
import { validateSubmission, type CrewPayload } from './crewDeliveryContract'
import { validateSpatialContinuity } from './crewSpatialContinuity'
import { resolveWorldContinuity } from './crewWorldContinuity'
import { numberCreativePayload } from './crewWorkPayload'

const director: CrewPayload = { shotBriefs: [
  { id: 'P1', contextId: 'hall', summary: '开门' },
  { id: 'P2', contextId: 'hall', summary: '进门' },
  { id: 'P3', contextId: 'room', summary: '落座' },
] }
const opening = () => ({
  scene: '走廊', anchors: [{ name: '门框', location: '走廊东端' }],
  characters: [{ name: '甲', appearance: '灰外套', anchor: '门框', position: '门内半步', posture: '站立',
    bodyFacing: '门外', faceFacing: '门外', gazeTarget: '门把', expression: '平静', actionPhase: '停步', contact: '手握门把' }],
  props: [{ name: '门把', anchor: '门框', position: '东侧门板中段', state: '水平' }],
  lighting: '窗光', environment: '风停', sound: '脚步停下', dialoguePhase: '尚未开口',
})
const axis = () => ({
  axisId: '门口', axisEnds: ['甲', '门把'], sideAnchors: { A: '窗侧', B: '墙侧' },
  allowedSides: ['A', 'B'], cameraSides: ['A'], eyelines: [{ character: '甲', target: '门把', screenDirection: 'right' }],
})
const first = () => ({ id: 'S1', parentShotId: 'P1',
  worldContinuity: { initial: opening(), end: opening() }, spatialContinuity: axis() })
const cut = (endDelta: unknown = {}) => ({ id: 'S2', parentShotId: 'P2',
  worldContinuity: { endDelta }, spatialContinuity: { sameAxis: true, cameraSides: ['A'], directions: { 甲: 'left' } } })
type Row = Record<string, unknown>

describe('compact camera drafts', () => {
  it('expands after ID inference and before persistence, including a cut at a group boundary', () => {
    const draft = {
      shots: [
        { eventIds: ['E1'], worldContinuity: { initial: opening(), endDelta: { dialoguePhase: '甲未说完' } }, spatialContinuity: axis() },
        { eventIds: ['E2'], worldContinuity: { endDelta: { sound: '风声' } }, spatialContinuity: cut().spatialContinuity },
      ],
      groups: [{ shotIndexes: [1] }, { shotIndexes: [2] }],
    }
    const before = structuredClone(draft)
    const payload = numberCreativePayload(draft, 'cinematography', {
      director: { role: 'director', revision: 1, payload: { ...director, continuityVersion: 1 } },
      acting: { role: 'acting', revision: 1, payload: { events: [
        { id: 'E1', parentShotId: 'P1', text: '甲开口' }, { id: 'E2', parentShotId: 'P2', text: '门外起风' },
      ] } },
    })
    expect(draft).toEqual(before)
    expect(payload.groups?.[1].shotIds).toEqual(['shot-2'])
    expect(payload.shots?.[1]).toMatchObject({ parentShotId: 'P2', id: 'shot-2', spatialContinuity: {
      axisId: '门口', eyelines: [{ character: '甲', target: '门把', screenDirection: 'left' }],
    } })
    const resolved = resolveWorldContinuity(payload.shots!)
    expect(resolved.issues).toEqual([])
    expect(resolved.byShot.get('shot-2')?.start.dialoguePhase).toBe('甲未说完')
    expect(resolved.byShot.get('shot-2')?.end.sound).toBe('风声')
  })

  it('materializes independent full end states through cuts and resolves eyelines from openings, never endings', () => {
    const initial = opening()
    const shots = [
      { ...first(), worldContinuity: { initial, endDelta: {
        characters: [{ name: '甲', gazeTarget: '门外', actionPhase: '压下门把' }],
        props: [{ name: '门把', state: '压到一半' }],
      } } },
      { id: 'insert', parentShotId: 'P2', environmentOnly: true, worldContinuity: { endDelta: { sound: '弹簧声' } } },
      { ...cut({ characters: [{ name: '甲', gazeTarget: '门槛' }] }),
        spatialContinuity: { sameAxis: true, allowedSides: ['A'], cameraSides: ['A'], eyelines: [{ character: '甲' }] } },
      { ...cut(), id: 'S3' },
    ]
    expandCameraDraft(shots, director)
    const result = resolveWorldContinuity(shots)
    expect(result.issues).toEqual([])
    expect(initial).toEqual(opening())
    const start = result.byShot.get('S2')!.start
    expect(start).toMatchObject({ props: [{ state: '压到一半' }], sound: '弹簧声', characters: [{ position: '门内半步', gazeTarget: '门外' }] })
    expect(shots[2].spatialContinuity).toEqual({ ...axis(), allowedSides: ['A'], eyelines: [{ character: '甲', target: '门外' }] })
    expect(shots[3].spatialContinuity).toEqual({ ...axis(), allowedSides: ['A'], eyelines: [{ character: '甲', target: '门槛', screenDirection: 'left' }] })
    expect(shots[3].spatialContinuity!.allowedSides).not.toBe(shots[2].spatialContinuity!.allowedSides)
    expect(result.byShot.get('S3')!.end.props).not.toBe(start.props)
    expect(JSON.stringify(shots)).not.toMatch(/sameAxis|directions|endDelta/)
    const full = structuredClone(shots)
    expandCameraDraft(shots, director)
    expect(shots).toEqual(full)
  })

  it('keeps explicit conflicts visible and requires each camera path and eyeline declaration', () => {
    const shots = [first(), { ...cut(), spatialContinuity: { sameAxis: true, eyelines: [{ character: '甲', target: '乙' }] } },
      { ...cut(), id: 'S3', spatialContinuity: { sameAxis: true, cameraSides: ['A'] } }]
    expandCameraDraft(shots, director)
    expect(resolveWorldContinuity(shots).issues[0].path).toContain('eyelines[0]')
    expect(validateSpatialContinuity(shots[1].spatialContinuity, 's')[0].path).toBe('s.cameraSides')
    expect(validateSpatialContinuity(shots[2].spatialContinuity, 's')[0].path).toBe('s.eyelines')
  })

  it('retains explicit movement checks for new and relocated subjects in a full submission', () => {
    const initial = opening()
    const shot = { ...first(), worldContinuity: {
      initial, endDelta: {
        characters: [{ name: '甲', position: '门外半步' }, { ...initial.characters[0], name: '乙' }],
        props: [{ ...initial.props[0], name: '钥匙', state: '插入锁孔' }],
      },
    }, title: '过门', eventIds: ['E'], duration: 3, summary: '甲出门', lens: '广角', focus: '甲',
    cameraPosition: '窗侧', framing: '甲的侧面', foreground: '门框', midground: '甲', background: '走廊',
    endFraming: '甲站定', movement: '固定', sound: '脚步', lighting: '窗光', lightingChange: '稳定' }
    expandCameraDraft([shot], director)
    const submit = () => validateSubmission({ role: 'cinematography', revision: 1, payload: {
      templateVersion: 2, continuityVersion: 1, coverageVersion: 1, planVersion: 'P', actingRevision: 1,
      shots: [shot], groups: [{ id: 'G', shotIds: ['S1'], performanceTimeline: [{ eventId: 'E', start: 0, end: 3 }] }],
    } })
    expect(submit().map(i => i.path)).toEqual(Array(3).fill('payload.shots[0].worldContinuity.movements'))
    Object.assign(shot.worldContinuity, { movements: ['甲', '乙', '钥匙'].map(name => ({
      kind: name === '钥匙' ? 'prop' : 'character', name, basis: '甲迈步出门，露出乙与锁孔里的钥匙',
    })) })
    expect(submit()).toEqual([])
  })

  it('uses fresh state on a transition and resets the last axis across both cuts and inserts', () => {
    const initial = opening()
    initial.characters[0].gazeTarget = '窗'
    const fresh = { initial, transition: { kind: 'timeJump', basis: '次日' }, endDelta: { sound: '钟声' } }
    const reset = { ...cut(), worldContinuity: fresh, spatialContinuity: { ...axis(), eyelines: [{ character: '甲' }] } }
    const shots = [first(), reset]
    expandCameraDraft(shots, director)
    expect(resolveWorldContinuity(shots).byShot.get('S2')?.end.characters[0].gazeTarget).toBe('窗')
    expect(reset.spatialContinuity.eyelines[0]).toEqual({ character: '甲', target: '窗' })
    const change = { ...fresh, end: opening() }
    expect(() => expandCameraDraft([first(), { ...cut(), worldContinuity: change }], director)).toThrow('sameAxis')
    expect(() => expandCameraDraft([first(), { id: 'I', parentShotId: 'P1', environmentOnly: true, worldContinuity: change }, cut()], director)).toThrow('sameAxis')
    expect(() => expandCameraDraft([first(), { ...cut(), parentShotId: 'P3' }], director)).toThrow('sameAxis')
    expect(() => expandCameraDraft([first(), cut()], undefined)).toThrow('sameAxis')
  })

  it.each<[Row, string]>([
    [{ endDelta: {}, end: opening() }, '只能填写一个'],
    [{ endDelta: {}, movement: [] }, '.movement'],
    [{ endDelta: { anchors: [] } }, '固定地标'],
    [{ endDelta: { light: '灯' } }, '.light'],
    [{ endDelta: { characters: [{ name: '甲', phase: '进门' }] } }, '.phase'],
    [{ endDelta: { characters: [{ name: '乙', gazeTarget: '门把' }] } }, '完整字段'],
    [{ endDelta: { props: [{ name: '门把' }, { name: '门把' }] } }, '重复'],
    [{ endDelta: { props: null } }, '增量数组'],
    [{ endDelta: {}, transition: { kind: 'sceneChange', basis: '室外' } }, 'initial'],
  ])('rejects unsafe end-state shorthand %#', (worldContinuity, part) => {
    expect(() => expandCameraDraft([first(), { ...cut(), worldContinuity }], director)).toThrow(part)
  })

  it.each<[Row, string]>([
    [{ sameAxis: true, axisEnds: ['乙', '甲'] }, 'axisEnds'],
    [{ sameAxis: true, allowedSide: ['A'] }, 'allowedSide'],
    [{ sameAxis: 'true' }, 'sameAxis'],
    [{ directions: {}, eyelines: [] }, '二选一'],
    [{ directions: { 乙: 'left' } }, '起幅人物'],
    [{ directions: { 甲: null } }, '画面方向'],
    [{ eyelines: [{ character: '甲', direction: 'left' }] }, '.direction'],
  ])('rejects ambiguous spatial shorthand %#', (spatialContinuity, part) => {
    expect(() => expandCameraDraft([first(), { ...cut(), spatialContinuity }], director)).toThrow(part)
  })
})
