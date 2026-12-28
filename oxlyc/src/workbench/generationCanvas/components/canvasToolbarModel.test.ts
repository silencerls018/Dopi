import { describe, expect, it } from 'vitest'
import { CANVAS_TOOLBAR_NODE_GROUPS, canvasToolbarNodeKinds } from './canvasToolbarModel'

describe('canvas toolbar node model', () => {
  it('keeps all creation tools and ComfyUI directly available', () => {
    expect(canvasToolbarNodeKinds()).toEqual([
      'text',
      'image',
      'video',
      'audio',
      'whiteboard',
      'cthink',
      'comfyui',
    ])
  })

  it('separates common tools from workflows and leaves out legacy nodes', () => {
    expect(CANVAS_TOOLBAR_NODE_GROUPS).toEqual([
      ['text', 'image', 'video', 'audio', 'whiteboard'],
      ['cthink', 'comfyui'],
    ])
    for (const kind of ['panorama', 'scene3d', 'model3d']) expect(canvasToolbarNodeKinds()).not.toContain(kind)
    expect(canvasToolbarNodeKinds()).not.toContain('more')
  })
})
