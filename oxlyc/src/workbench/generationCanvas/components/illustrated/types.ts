import type { WebGLRenderer } from 'three'

/** The host owns the image and renderer. A scene owns only its geometry, materials and textures. */
export type SceneFactory = (renderer: WebGLRenderer, source: HTMLImageElement) => {
  render: (timeSeconds: number, pointerX: number, pointerY: number, zoom: number) => void
  dispose: () => void
}
