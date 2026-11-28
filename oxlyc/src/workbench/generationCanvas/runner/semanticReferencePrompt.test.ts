import { describe, expect, it } from 'vitest'
import { appendSemanticReferenceDirectives } from './semanticReferencePrompt'

describe('appendSemanticReferenceDirectives', () => {
  it('uses the final sent image index for style and composition references', () => {
    const prompt = appendSemanticReferenceDirectives('主体动作。', ['hero.png', 'style.png', 'layout.png'], {
      styleReferenceImages: ['style.png'],
      compositionReferenceImages: ['layout.png'],
    })
    expect(prompt).toContain('@image2 作为视觉风格参考')
    expect(prompt).toContain('@image3 作为构图参考')
    expect(prompt).toContain('禁止继承其中任何人物的脸部特征与身份')
    expect(prompt).toContain('以正文明确指定的主体及其数量为唯一内容依据')
    expect(prompt).toContain('禁止继承额外人物、物体、道具、场景内容')
    expect(prompt.endsWith('也禁止继承其材质、色彩、光影、画风、纹理和渲染质感。')).toBe(true)
  })

  it('does not mention a reference that was not included in the final model input', () => {
    expect(appendSemanticReferenceDirectives('原提示词', ['sent.png'], {
      styleReferenceImages: ['dropped.png'],
    })).toBe('原提示词')
  })
})
