import type { GenerationNodeKind } from '../model/generationCanvasTypes'

export const CANVAS_TOOLBAR_NODE_GROUPS = [
  ['text', 'image', 'video', 'audio'],
  ['model3d', 'whiteboard', 'panorama'],
  ['cthink', 'comfyui'],
] as const satisfies readonly (readonly GenerationNodeKind[])[]

export function canvasToolbarNodeKinds(): GenerationNodeKind[] {
  return CANVAS_TOOLBAR_NODE_GROUPS.flat()
}
