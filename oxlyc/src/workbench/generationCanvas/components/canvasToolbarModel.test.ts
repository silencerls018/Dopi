import { describe, expect, it } from 'vitest'
import { CANVAS_TOOLBAR_NODE_GROUPS, canvasToolbarNodeKinds } from './canvasToolbarModel'

describe('canvas toolbar node model', () => {
  it('keeps all creation tools and ComfyUI directly available', () => {
    expect(canvasToolbarNodeKinds()).toEqual([
      'text',
      'image',
      'video',
      'audio',
      'model3d',
      'whiteboard',
      'panorama',
      'cthink',
      'comfyui',
    ])
  })

  it('separates C-Think, core media and spatial tools without an overflow group', () => {
    expect(CANVAS_TOOLBAR_NODE_GROUPS).toHaveLength(3)
    expect(CANVAS_TOOLBAR_NODE_GROUPS[2]).toEqual(['cthink', 'comfyui'])
    expect(CANVAS_TOOLBAR_NODE_GROUPS[0]).toEqual(['text', 'image', 'video', 'audio'])
    expect(CANVAS_TOOLBAR_NODE_GROUPS[1]).toEqual(['model3d', 'whiteboard', 'panorama'])
    expect(canvasToolbarNodeKinds()).not.toContain('scene3d')
    expect(canvasToolbarNodeKinds()).not.toContain('more')
  })
})
