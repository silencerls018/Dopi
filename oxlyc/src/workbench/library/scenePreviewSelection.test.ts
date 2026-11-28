import { describe, expect, it } from 'vitest'
import { selectScenePreviewImages } from './scenePreviewSelection'

describe('selectScenePreviewImages', () => {
  it('按创建时间选择最早、中间、最新三张', () => {
    expect(selectScenePreviewImages([
      { url: 'latest', createdAt: 50 },
      { url: 'second', createdAt: 20 },
      { url: 'earliest', createdAt: 10 },
      { url: 'middle', createdAt: 30 },
      { url: 'fourth', createdAt: 40 },
    ])).toEqual(['earliest', 'middle', 'latest'])
  })

  it('不足三张时按时间顺序全部展示，并去掉重复 URL', () => {
    expect(selectScenePreviewImages([
      { url: 'b', createdAt: 20 },
      { url: 'a', createdAt: 10 },
      { url: 'a', createdAt: 30 },
    ])).toEqual(['a', 'b'])
  })
})
