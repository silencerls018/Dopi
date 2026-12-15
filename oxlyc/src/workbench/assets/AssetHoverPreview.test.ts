// hover 放大浮层定位（#52「鼠标放置参考图自动弹出放大图片」）。默认贴块右侧，贴边翻左/夹回视口。
import { describe, expect, it } from 'vitest'
import { assetHoverPreviewBounds } from './useAssetHoverPreview'

const VIEWPORT = { width: 1440, height: 900 }

describe('assetHoverPreviewBounds', () => {
  it('右侧空间够 → 放块右侧（right+8）', () => {
    const pos = assetHoverPreviewBounds({ left: 200, right: 256, top: 300 }, VIEWPORT)
    expect(pos.left).toBe(264)
    expect(pos.top).toBe(300)
  })

  it('贴右边（右侧放不下）→ 翻到块左侧', () => {
    const pos = assetHoverPreviewBounds({ left: 1300, right: 1356, top: 300 }, VIEWPORT)
    expect(pos.left).toBe(1300 - 320 - 8) // 972
  })

  it('贴顶部 → top 夹到 ≥8', () => {
    const pos = assetHoverPreviewBounds({ left: 200, right: 256, top: 2 }, VIEWPORT)
    expect(pos.top).toBe(8)
  })

  it('贴底部 → top 上移到浮层不溢出视口', () => {
    const pos = assetHoverPreviewBounds({ left: 200, right: 256, top: 880 }, VIEWPORT)
    expect(pos.top).toBe(900 - 320 - 16) // 564
  })

  it('左侧也不够（窄视口）→ left 夹到 ≥8，不跑出屏幕', () => {
    const pos = assetHoverPreviewBounds({ left: 40, right: 96, top: 300 }, { width: 200, height: 900 })
    expect(pos.left).toBe(8)
    expect(pos.width).toBe(184)
    expect(pos.height).toBe(184)
  })
})

describe('asset mention hover preview position', () => {
  it('opens to the right when there is room and vertically clamps to the viewport', () => {
    expect(assetHoverPreviewBounds(
      { left: 100, right: 130, top: 2, height: 22 },
      { width: 1000, height: 700 },
      'image',
    )).toEqual({ left: 138, top: 8, width: 280, height: 180 })
  })

  it('flips to the left near the right edge', () => {
    expect(assetHoverPreviewBounds(
      { left: 900, right: 930, top: 300, height: 22 },
      { width: 1000, height: 700 },
      'image',
    )).toEqual({ left: 612, top: 221, width: 280, height: 180 })
  })
})
