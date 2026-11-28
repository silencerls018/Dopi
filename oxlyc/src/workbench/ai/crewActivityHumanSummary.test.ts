import { describe, expect, it } from 'vitest'
import { humanReadableCrewSummary } from './crewActivityHumanSummary'
import type { CrewActivityEvent } from './crewActivityModel'

const base: CrewActivityEvent = {
  id: 'event-1', kind: 'assignment', fromRoleId: 'film-director', toRoleId: 'cinematographer',
  title: '夜晚出租屋摄影方案', content: '{"machine":"contract"}', status: 'running', at: 1,
}

describe('human-readable crew activity', () => {
  it('explains an assignment without invoking or depending on a model', () => {
    expect(humanReadableCrewSummary(base, { from: '导演', to: '摄影师', language: 'zh-CN' }))
      .toContain('画幅比例/aspect ratio')
  })

  it('turns a structured handoff into a concise role-specific reply', () => {
    const summary = humanReadableCrewSummary({
      ...base,
      kind: 'reply',
      fromRoleId: 'cinematographer',
      toRoleId: 'film-director',
      directorShots: [{
        shotId: 'SHOT-01',
        emotionalPressure: '人物压住悲伤，不愿让对方看出来',
        audienceEffect: '让观众感到克制',
        visibleBeatChange: '目光移向窗外',
      }],
      content: JSON.stringify({
        schema: 'cinematography-handoff/v2',
        shot_intent: '用克制的推进逐渐靠近人物',
        camera: { framing: '中景', movement: '缓慢推进', aspect_ratio: '16:9', aspect_ratio_basis: '用户锁定横版', composition: '左侧人物，右侧留白' },
        cuts: [{
          cut_id: 'CUT-01', emotion_source_shot_id: 'SHOT-01',
          camera: { framing: '中景', position: '人物正前方', movement: '微微缓推' },
          focus_depth: '焦点保持在人物眼睛',
          movement_rationale: '悲伤需要慢慢显露，不能突然逼近人物',
        }],
      }),
    }, { from: '摄影师', to: '导演', language: 'zh-CN' })

    expect(summary).toContain('摄影师回复导演：')
    expect(summary).toContain('画幅比例/aspect ratio：16:9')
    expect(summary).toContain('用户锁定横版')
    expect(summary).toContain('左侧人物，右侧留白')
    expect(summary).toContain('整体摄影思路：用克制的推进逐渐靠近人物')
    expect(summary).toContain('第一个镜头（CUT-01）')
    expect(summary).toContain('景别用中景')
    expect(summary).toContain('运镜采用微微缓推')
    expect(summary).toContain('人物压住悲伤')
    expect(summary).toContain('悲伤需要慢慢显露')
    expect(summary).toContain('\n\n1. 第一个镜头')
  })

  it('marks missing cinematography fields instead of inventing an explanation', () => {
    const summary = humanReadableCrewSummary({
      ...base,
      kind: 'reply',
      fromRoleId: 'cinematographer',
      toRoleId: 'film-director',
      content: JSON.stringify({ schema: 'cinematography-handoff/v2', cuts: [{}] }),
    }, { from: '摄影师', to: '导演', language: 'zh-CN' })

    expect(summary).toContain('整体摄影思路：缺失')
    expect(summary).toContain('第一个镜头（缺失）')
    expect(summary).toContain('景别用缺失')
    expect(summary).toContain('情绪要求是“缺失”')
    expect(summary).toContain('希望观众感受到“缺失”')
    expect(summary).toContain('需要抓住的变化是“缺失”')
    expect(summary).toContain('设计的原因是：缺失')
  })

  it.each(['hold', 'change'])('shows the gaffer’s %s decision, evidence and visible result', (recommendation) => {
    const summary = humanReadableCrewSummary({ ...base, kind: 'reply', fromRoleId: 'gaffer', toRoleId: 'film-director',
      content: JSON.stringify({ motivation: '窗光/window light：左侧窗户', exposure: '曝光/exposure：保留眼睛细节',
        dramatic_change_assessments: [{ lighting_beat_id: 'LIGHT-1', time_range: '3–5s', recommendation,
          reason: '让视线变化成为注意中心', motivated_source: '左侧窗户与门扇', visible_change: '面部亮度变化的具体判断', continuity_locks: ['光向不反转'] }],
        cuts: [{ cut_id: 'CUT-1', key_direction: '左侧', exposure: '保护高光' }],
      }),
    }, { from: '灯光师', to: '导演', language: 'zh-CN' })
    expect(summary).toContain(recommendation === 'hold' ? '保持稳定/hold' : '光线变化/lighting change')
    for (const detail of ['让视线变化成为注意中心', '面部亮度变化的具体判断', '光向不反转', '保护高光', '曝光/exposure']) expect(summary).toContain(detail)
    expect(summary).not.toContain('灯光方案已完成')
  })
})
