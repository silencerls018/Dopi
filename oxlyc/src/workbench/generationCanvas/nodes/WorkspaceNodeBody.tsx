import React from 'react'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
const CThink = lazyWithChunkBoundary('C-Think AI 工作台', () => import('./cthink/CThinkNodeBody'))
const Comfyui = lazyWithChunkBoundary('ComfyUI 工作流', () => import('./comfyui/ComfyuiNodeBody'))
export function WorkspaceNodeBody(props: { node: GenerationCanvasNode; selected: boolean; readOnly?: boolean }) {
  return props.node.kind === 'comfyui' ? <Comfyui {...props} /> : <CThink node={props.node} />
}
