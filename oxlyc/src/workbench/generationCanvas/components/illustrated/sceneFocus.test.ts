import type { Camera, Scene, WebGLRenderer } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createScene } from './harbor'
import { readSceneFocus, registerSceneFocus } from './sceneFocus'

function fixture() {
  const stage = {}
  const canvas = {
    width: 1600, height: 900, closest: () => stage,
    getBoundingClientRect: () => ({ left: 40, top: 20, width: 800, height: 450 }),
  } as unknown as HTMLCanvasElement
  const hit = { matches: () => true, closest: () => stage }
  const host = { querySelector: () => canvas, ownerDocument: { elementFromPoint: () => hit } } as unknown as HTMLElement
  return { canvas, hit, host }
}

describe('scene focus', () => {
  it('projects only on demand into this workspace and ignores cards and disposed scenes', () => {
    const { canvas, host, hit } = fixture()
    const project = vi.fn(() => ({ x: .5, y: -.5, z: .5 }))
    const release = registerSceneFocus(canvas, project)
    expect(readSceneFocus(fixture().host)).toBeUndefined()
    expect(project).not.toHaveBeenCalled()
    expect(readSceneFocus(host)).toEqual({ x: 640, y: 357.5 })
    hit.matches = () => false
    expect(readSceneFocus(host)).toBeUndefined()
    hit.matches = () => true
    hit.closest = () => ({})
    expect(readSceneFocus(host)).toBeUndefined()
    release()
    expect(readSceneFocus(host)).toBeUndefined()
    expect(project).toHaveBeenCalledTimes(3)
  })

  it('tracks the rendered lead shuttle with its live perspective camera', () => {
    const { canvas, host } = fixture()
    const renderer = {
      domElement: canvas,
      render(scene: Scene, camera: Camera) {
        scene.updateMatrixWorld()
        camera.updateMatrixWorld()
      },
    } as WebGLRenderer
    const harbor = createScene(renderer, {} as HTMLImageElement)
    harbor.render(0, 0, 0, 1)
    const start = readSceneFocus(host)!
    expect(start.x).toBeGreaterThan(40)
    expect(start.y).toBeLessThan(245)
    harbor.render(0, 1, -1, 1.12)
    expect(readSceneFocus(host)?.x).not.toEqual(start.x)
    harbor.render(4, 0, 0, 1)
    expect(readSceneFocus(host)?.x).toBeGreaterThan(start.x)
    harbor.render(13, 0, 0, 1)
    expect(readSceneFocus(host)).toBeUndefined()
    harbor.render(24, 0, 0, 1)
    expect(readSceneFocus(host)).toBeDefined()
    harbor.dispose()
    expect(readSceneFocus(host)).toBeUndefined()
  })
})
