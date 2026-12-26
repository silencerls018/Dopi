import type { ComponentType } from 'react'
import type { demoSettings } from './demoSettings'

/** Dopi hosts one React Bits effect at a time, without registering global input handlers. */
export interface SceneRuntime {
  input: EventTarget
  readonly pixelRatio: number
  requestFrame(callback: FrameRequestCallback): number
  cancelFrame(id: number): void
  unavailable(error?: unknown): void
}

export type SceneComponent = ComponentType<{ runtime: SceneRuntime }>
export const loaders: Record<keyof typeof demoSettings, () => Promise<{ default: SceneComponent }>>
