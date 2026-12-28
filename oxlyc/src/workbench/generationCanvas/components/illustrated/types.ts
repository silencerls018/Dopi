import type { WebGLRenderer } from 'three'

/** The host owns the image and renderer. A scene owns only its geometry, materials and textures. */
export interface SceneFactory {
  (renderer: WebGLRenderer, source: HTMLImageElement): {
    // scale is the subtle illustration zoom. A perspective camera also needs the uncropped viewport ratio.
    render: (timeSeconds: number, pointerX: number, pointerY: number, scale: number, viewportZoom: number) => void
    dispose: () => void
  }
  budget?: { maxPixels: number; frameInterval: number; antialias: boolean; powerPreference?: WebGLPowerPreference }
}
