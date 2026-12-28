import { describe, expect, it } from 'vitest'
import { getDefaultCategoryForNodeKind } from './generationNodeKinds'

describe('getDefaultCategoryForNodeKind', () => {
  it('character → cast（角色）', () => {
    expect(getDefaultCategoryForNodeKind('character')).toBe('cast')
  })
  it('旧项目中的场景资产默认归入 scene 分组', () => {
    for (const kind of ['scene', 'panorama', 'scene3d', 'model3d'] as const) {
      expect(getDefaultCategoryForNodeKind(kind)).toBe('scene')
    }
  })
  it('镜头类 kind 都归分镜 shots（拿到「镜头 N」编号）', () => {
    for (const kind of ['image', 'video', 'keyframe', 'shot', 'output', 'text'] as const) {
      expect(getDefaultCategoryForNodeKind(kind)).toBe('shots')
    }
  })
})
