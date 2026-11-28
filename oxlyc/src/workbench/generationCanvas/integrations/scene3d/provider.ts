import type { ComponentType } from 'react'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { CameraMoveSpec, StagingSpec } from './contracts'

export type Scene3DEditorProps = {
  node: GenerationCanvasNode
  width?: number
  height?: number
  readOnly?: boolean
}

export type Scene3DReferenceContext = {
  targetNodeId?: string
  inContext: <T>(action: () => T) => T
}

/** Replacement providers own rendering and completion; existing node metadata stays opaque. */
export interface Scene3DProvider {
  Editor: ComponentType<Scene3DEditorProps>
  createStagingReference(spec: StagingSpec, context: Scene3DReferenceContext): Promise<{
    stagingNodeId: string | null
    targetNodeId: string | null
    message: string
  }>
  createCameraMove(spec: CameraMoveSpec, context: Scene3DReferenceContext): Promise<{
    cameraMoveNodeId: string | null
    targetNodeId: string | null
    message: string
  }>
}

let provider: Scene3DProvider | null = null
const listeners = new Set<() => void>()
export const getScene3DProvider = (): Scene3DProvider | null => provider
export function subscribeScene3DProvider(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Register during integration setup; the disposer cannot unregister a newer provider. */
export function registerScene3DProvider(next: Scene3DProvider): () => void {
  provider = next
  listeners.forEach((listener) => listener())
  return () => {
    if (provider !== next) return
    provider = null
    listeners.forEach((listener) => listener())
  }
}

export function requireScene3DProvider(): Scene3DProvider {
  if (!provider) throw new Error('scene3d_provider_unavailable:旧 3D 场景已移除，尚未接入替代实现；未创建节点或生成参考。')
  return provider
}
