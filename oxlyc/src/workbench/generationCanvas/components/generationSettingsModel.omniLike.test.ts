// 回归：画布生成设定里的「此模型没有全能参考模式」提示曾对 6home 误报。
//
// 2026-10-31 用户实测：6home 视频（档案 sixhome-video）在画布生成设定里弹
// 「此模型没有全能参考模式，将使用其支持的生成模式。」——但 6home 的唯一模式
// 「参考生视频」声明了 image_ref(30) + audio_ref(10) 两组数组槽，是**吃参考**的模型。
//
// 根因：判据写的是**模式名**（vendorTerm === '全能参考' || id === 'omni' || id === 'multimodal'），
// 6home 的模式 id 是 'reference'、中文叫「参考生视频」，名字对不上就被判「没有全能参考」。
//
// 修法：**档案显式声明** archetype.omniLike = true。
// 不用「有 image_ref 数组槽就算」那种语义判据：那会波及所有多图档案，属于通用行为变更。
// 档案自己声明后，没声明的档案行为一字不变。
import { describe, expect, it } from 'vitest'
import { hasOmniLikeMode } from './generationSettingsModel'
import { getArchetypeById } from '../../../config/modelArchetypes'

describe('hasOmniLikeMode · 6home 不该被误报「没有全能参考模式」', () => {
  it('6home：模式名不是「全能参考」，但档案显式声明了 omniLike → 算多参考模式', () => {
    const archetype = getArchetypeById('sixhome-video')!
    expect(archetype.modes[0].id).toBe('reference')
    expect(archetype.modes[0].vendorTerm).not.toBe('全能参考')
    expect(archetype.omniLike).toBe(true)
    expect(hasOmniLikeMode(archetype)).toBe(true)
  })

  it('没声明 omniLike 的档案 → 维持既有行为（缺省即旧判据）', () => {
    // 造一个「有 30 张参考图、模式名不叫全能参考、也没声明 omniLike」的档案：
    // 这类档案在本次改动之前判 false，改动之后必须仍然是 false。
    const undeclared = {
      id: 'x', family: 'x', label: 'x', kind: 'video' as const,
      defaultModeId: 'reference', transportTaskKind: 'image_to_video' as const,
      identifierPatterns: ['x'],
      modes: [{
        id: 'reference', intent: 'character' as const, vendorTerm: '参考生视频', hint: '',
        promptRequired: true, params: [],
        slots: [{ kind: 'image_ref' as const, label: '参考图', min: 1, max: 30, group: 'g', groupLabel: '参考图片' }],
      }],
    }
    expect(hasOmniLikeMode(undeclared)).toBe(false)
  })
})
