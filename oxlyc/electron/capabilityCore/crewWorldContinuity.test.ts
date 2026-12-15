import { describe, expect, it } from 'vitest'
import { resolveWorldContinuity, type WorldState } from './crewWorldContinuity'
import { renderClosingChanges, renderWorldChanges } from './crewWorldPresentation'

const rink = (): WorldState => ({
  scene: '冰场', anchors: [{ name: '红线', location: '冰面中心横线' }],
  characters: [{ name: '甲', appearance: '蓝色比赛服', anchor: '红线', position: '西侧两步', posture: '单膝跪着',
    bodyFacing: '北侧', faceFacing: '西侧', gazeTarget: '看台', expression: '咬牙', actionPhase: '刚止滑', contact: '手掌抵冰' }],
  props: [{ name: '冰刀套', anchor: '红线', position: '线边东侧', state: '倒扣' }],
  lighting: '顶光', environment: '低温白雾', sound: '冰刀摩擦声渐止', dialoguePhase: '场内安静',
})
const shot = (id: string, worldContinuity: unknown, extra = {}) => ({ id, worldContinuity, ...extra })

describe('full world-state continuity in chronological shot order', () => {
  it('shows a last-shot return even when that prop or actor ends exactly where the node began', () => {
    const opening = rink(), lastShotStart = rink(), end = rink()
    lastShotStart.props[0].position = '线边西侧'
    end.characters[0].actionPhase = '起身'
    const closing = renderClosingChanges(opening, end, lastShotStart)
    expect(closing).toContain('动作进度：起身')
    expect(closing).toContain('镜末恢复：冰刀套（实际位置：线边东侧）')
    expect(closing).not.toContain('蓝色比赛服')
  })
  it('deduplicates an exact cut action only for the named actor and retains its closing change', () => {
    const initial = rink(), end = rink()
    end.characters[0].actionPhase = '右手停稳'
    end.characters[0].contact = '左手握紧冰刀套'
    end.sound = '冰面静了'
    const printed = { finalActions: new Set(['甲右手停稳', '乙左手握紧冰刀套']), sound: '冰面静了', lighting: [] }
    expect(renderWorldChanges(initial, end, printed)).toBe('甲（接触：左手握紧冰刀套）')
    expect(renderClosingChanges(initial, end)).toContain('动作进度：右手停稳')
    expect(renderClosingChanges(initial, end)).toContain('现场声：冰面静了')
  })
  it('inherits offscreen positions and performance exactly on cuts, across environment inserts and camera changes', () => {
    const initial = rink(), landed = rink(), silent = rink()
    landed.characters[0].expression = '松了一口气'
    silent.characters[0].expression = '轻轻闭眼'
    const result = resolveWorldContinuity([
      shot('wide', { initial, end: landed }),
      shot('empty-cutaway', { end: silent }, { environmentOnly: true, parentShotId: '另一个父镜' }),
      shot('close', { end: silent }, { cameraPosition: '看台上方' }),
    ])
    expect(result.issues).toEqual([])
    expect(result.byShot.get('empty-cutaway')?.start).toBe(landed)
    expect(result.byShot.get('close')?.start).toBe(silent)
  })

  it('requires a new complete opening and reason only when story time or place jumps', () => {
    const initial = rink(), after = { ...rink(), scene: '次日上午的冰场' }
    const first = shot('one', { initial, end: initial })
    expect(resolveWorldContinuity([first, shot('two', { initial: after, end: after })]).issues).toEqual(
      expect.arrayContaining([expect.objectContaining({path: 'payload.shots[1].worldContinuity.initial'})]))
    expect(resolveWorldContinuity([first, shot('two', {transition: {kind: 'timeJump', basis: ''}, end: after})]).issues).toHaveLength(2)
    const valid = resolveWorldContinuity([first, shot('two', { initial: after, end: after, transition: {kind: 'timeJump', basis: '剧本跳至翌日上午'} })])
    expect(valid.issues).toEqual([])
    expect(valid.byShot.get('two')?.start.scene).toBe('次日上午的冰场')
  })

  it('only changes positions relative to fixed landmarks when that change is accounted for', () => {
    const initial = rink(), end = rink()
    end.characters[0].position = '东侧一臂'
    const problems = (data: unknown) => resolveWorldContinuity([shot('one', data)]).issues
    expect(problems({ initial, end })[0].path).toContain('movements')
    const movements = [{ kind: 'character', name: '甲', basis: '撑冰起身滑过红线' }]
    expect(problems({ initial, end, movements })).toEqual([])
    end.props = []
    expect(problems({ initial, end, movements })[0].message).toContain('冰刀套')
    end.props = initial.props
    end.anchors[0].location = '西侧看台上方'
    expect(problems({ initial, end, movements })[0].message).toContain('红线')
    end.anchors = initial.anchors
    end.characters[0].anchor = '不存在的墙'
    expect(problems({ initial, end, movements })[0].path).toMatch(/characters\[0\].anchor/)
  })

  it('requires a physical location even when a person or prop is outside the new shot', () => {
    const initial = rink()
    initial.characters[0].position = '画面右侧'
    initial.props[0].position = '画外'
    const result = resolveWorldContinuity([shot('one', { initial, end: rink() })])
    expect(result.issues.map(issue => issue.path)).toEqual([
      'payload.shots[0].worldContinuity.initial.characters[0].position',
      'payload.shots[0].worldContinuity.initial.props[0].position',
    ])
  })

  it('rejects contradictory opening fields, missing details, shorthand and screen eyelines that contradict the current state', () => {
    const initial = rink(), end = rink()
    const issues = resolveWorldContinuity([shot('one', { initial, end }, {
      opening: '甲站在东侧', spatialContinuity: {eyelines: [{character: '甲', target: '替补席'}]},
    })]).issues
    expect(issues.map(x => x.path)).toEqual(['payload.shots[0].opening', 'payload.shots[0].spatialContinuity.eyelines[0]'])
    end.characters[0].actionPhase = '同上一镜'
    end.characters[0].faceFacing = ''
    expect(resolveWorldContinuity([shot('one', {initial, end})]).issues.map(x => x.path)).toEqual(
      expect.arrayContaining(['payload.shots[0].worldContinuity.end.characters[0].actionPhase', 'payload.shots[0].worldContinuity.end.characters[0].faceFacing']))
  })
})
