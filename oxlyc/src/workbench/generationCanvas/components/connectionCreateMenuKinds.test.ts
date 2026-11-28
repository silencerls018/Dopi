import { describe, expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { availableConnectionCreateKinds } from './connectionCreateMenuKinds'

function node(kind: GenerationCanvasNode['kind'], resultType?: 'image' | 'video' | 'audio'): GenerationCanvasNode {
  const value = createGenerationNode({ id: `source-${kind}`, kind })
  return resultType
    ? { ...value, result: { id: 'result', type: resultType, url: `result.${resultType}`, createdAt: 1 } }
    : value
}

describe('availableConnectionCreateKinds', () => {
  it('图片从右侧拖出时保留图片改图入口，并继续显示文本、画板和视频', () => {
    expect(availableConnectionCreateKinds(node('image', 'image'), 'right', [])).toEqual([
      'video',
      'image',
      'whiteboard',
      'text',
    ])
  })

  it('导入的视频素材按真实媒体类型过滤，不显示图片、画板和声音', () => {
    expect(availableConnectionCreateKinds(node('asset', 'video'), 'right', [])).toEqual([
      'video',
      'text',
    ])
  })

  it('文本只显示真正接受文本提示词连接的图片、视频和声音', () => {
    expect(availableConnectionCreateKinds(node('text'), 'right', [])).toEqual([
      'video',
      'image',
      'audio',
    ])
  })

  it('画板不会继续派生另一个画板', () => {
    expect(availableConnectionCreateKinds(node('whiteboard'), 'right', [])).toEqual([
      'video',
      'image',
      'text',
    ])
  })

  it('从图片左侧反向拖出时按真实方向过滤', () => {
    expect(availableConnectionCreateKinds(node('image', 'image'), 'left', [])).toEqual(['image', 'whiteboard', 'text'])
  })
})
