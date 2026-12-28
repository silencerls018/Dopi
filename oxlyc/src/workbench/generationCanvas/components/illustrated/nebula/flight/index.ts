import type { SceneFactory } from '../../types'
import { buildField, decodeVolume } from './data'
import { createVolumeScene } from './scene'

// An offline Electron renderer opens file: assets, for which fetch() is unavailable.
function readBytes(signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const cancel = () => xhr.abort()
    xhr.open('GET', './canvas-scenes/nebula-flight.bin')
    xhr.responseType = 'arraybuffer'
    xhr.onload = () => {
      if ((xhr.status === 0 || xhr.status === 200) && xhr.response?.byteLength) resolve(new Uint8Array(xhr.response))
      else reject(new Error('Cannot read the deep flight volume'))
    }
    xhr.onerror = () => reject(new Error('Cannot load the deep flight volume'))
    xhr.onabort = () => reject(signal.reason)
    xhr.onloadend = () => signal.removeEventListener('abort', cancel)
    signal.addEventListener('abort', cancel, { once: true })
    xhr.send()
  })
}

export async function loadScene(signal: AbortSignal) {
  const field = await buildField(await decodeVolume(await readBytes(signal), signal), signal)
  signal.throwIfAborted()
  const createScene: SceneFactory = (renderer) => {
    signal.throwIfAborted()
    const scene = createVolumeScene(renderer, field)
    let quality = 1,
      frames = 0,
      slow = 0,
      healthy = 0,
      start = 0,
      previous = 0
    return {
      render(time, x, y, _scale, zoom) {
        // Sample only continuous playback. A held node, hidden tab or text edit
        // must not be treated as a slow GPU. Use hysteresis to prevent pumping.
        const now = performance.now()
        if (!previous || now - previous > 650 || time === 0) {
          frames = slow = healthy = 0
          start = now
        } else {
          frames++
          const elapsed = now - start
          if (elapsed >= 1200) {
            const hz = (frames * 1000) / elapsed
            slow = hz < 19 ? slow + 1 : 0
            healthy = hz > 26 ? healthy + 1 : 0
            if (slow >= 2 || hz < 12) {
              quality = Math.max(0.45, quality - 0.18)
              slow = 0
            } else if (healthy >= 9) {
              quality = Math.min(1, quality + 0.1)
              healthy = 0
            }
            start = now
            frames = 0
          }
        }
        previous = now
        scene.render(time, x, y, zoom, quality)
      },
      dispose: scene.dispose,
    }
  }
  createScene.budget = { maxPixels: 5200000, frameInterval: 32, antialias: false, powerPreference: 'high-performance' }
  return { createScene }
}
