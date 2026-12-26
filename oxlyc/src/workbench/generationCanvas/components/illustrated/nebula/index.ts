import type { SceneFactory } from '../types'
import { createNebulaScene } from './scene'

/** Load the lighting volume only when this animated background is actually selected. */
export async function loadScene(signal: AbortSignal) {
  signal.throwIfAborted()
  const volume = new Image()
  volume.decoding = 'async'
  const cancel = () => volume.removeAttribute('src')
  signal.addEventListener('abort', cancel, { once: true })
  try {
    volume.src = './canvas-scenes/nebula-volume.webp'
    await volume.decode()
    signal.throwIfAborted()
  } finally {
    signal.removeEventListener('abort', cancel)
  }
  const createScene: SceneFactory = (renderer) => {
    signal.throwIfAborted()
    try {
      return createNebulaScene(renderer, volume)
    } finally {
      // The texture now owns the decoded voxel data.
      volume.removeAttribute('src')
    }
  }
  createScene.budget = { maxPixels: 830_000, frameInterval: 49, antialias: false }
  return { createScene }
}
