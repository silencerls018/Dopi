import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { SceneFactory } from '../types'
import { createGlass, CYCLE_SECONDS } from './glass'
import { darkness, makeUniforms, marble, silver } from './materials'

const { sin, cos, max, min, PI } = Math
const { lerp, smoothstep } = T.MathUtils
const MODEL = './canvas-scenes/vesper.glb'

// File-backed desktop builds and HTTP previews both use the bundled asset.
function readModel(signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', MODEL)
    request.responseType = 'arraybuffer'
    request.onload = () => {
      if ((request.status === 0 || request.status === 200) && request.response?.byteLength) resolve(request.response)
      else reject(new Error(`Cannot read Vesper Angel (${request.status})`))
    }
    request.onerror = () => reject(new Error('Cannot load Vesper Angel'))
    const abort = () => request.abort()
    request.onabort = () => reject(signal.reason)
    request.onloadend = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    request.send()
  })
}

// The figure and its aureole rotate together. The crown sits between the
// wings, while the finer outer circle and weighted threads pass behind them.
function aureole(uniforms: ReturnType<typeof makeUniforms>) {
  const group = new T.Group()
  const rays: T.BufferGeometry[] = []
  for (let i = -2; i <= 2; i++) {
    const angle = i * 0.401
    const length = 0.475 + 0.07 * (1 - cos(angle))
    const ray = new T.CylinderGeometry(0.0029, 0.009, length, 10)
    ray
      .translate(0, length / 2, 0)
      .rotateZ(angle)
      .translate(0, 0.3, -0.078)
    rays.push(ray)
  }
  rays.push(new T.TorusGeometry(0.114, 0.0023, 7, 96).translate(0, 0.295, -0.078))
  group.add(new T.Mesh(mergeGeometries(rays), silver(uniforms)))
  const thread = new T.LineBasicMaterial({ color: 0xa8b8b8, transparent: true, opacity: 0.49, depthWrite: false })
  const lines: T.Vector3[] = []
  const radius = 0.583
  const orbit = (angle: number) => new T.Vector3(radius * sin(angle), 0.193 + radius * cos(angle), -0.21)
  const beads: T.BufferGeometry[] = []
  for (let i = 0; i < 256; i++) lines.push(orbit((PI * i) / 128), orbit((PI * (i + 1)) / 128))
  for (const side of [-1, 1]) {
    const x = side * 0.412
    const top = 0.729 + side * 0.032,
      bottom = -0.454 - side * 0.047
    lines.push(new T.Vector3(x, top, -0.21), new T.Vector3(x, bottom, -0.21))
    const dy = Math.sqrt(radius * radius - x * x)
    for (const y of [top, 0.193 + dy, 0.193 - dy, bottom]) {
      beads.push(new T.SphereGeometry(0.0058, 10, 8).translate(x, y, -0.21))
    }
  }
  group.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(lines), thread))
  group.add(new T.Mesh(mergeGeometries(beads), new T.MeshBasicMaterial({ color: 0xdddcd2 })))
  return group
}

export async function loadScene(signal: AbortSignal, data?: ArrayBuffer) {
  const gltf = await new GLTFLoader().parseAsync(data ?? (await readModel(signal)), '')
  const stone = gltf.scene.children[0]
  if (!(stone instanceof T.Mesh) || !(stone.material instanceof T.MeshStandardMaterial) || !stone.material.map) {
    throw new Error('Invalid Vesper Angel model')
  }
  const plate = stone.material.map
  // The poster and renderer load concurrently. If the user already switched
  // modes, there may never be a WebGL scene to own the decoded bitmap.
  const releasePlate = () => {
    plate.dispose()
    if (plate.image instanceof ImageBitmap) plate.image.close()
  }
  if (signal.aborted) {
    releasePlate()
    throw signal.reason
  }
  signal.addEventListener('abort', releasePlate, { once: true })
  const createScene: SceneFactory = (renderer) => {
    signal.removeEventListener('abort', releasePlate)
    const scene = new T.Scene()
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 8)
    camera.position.z = 3
    const rig = new T.Group()
    const uniforms = makeUniforms()
    const glass = createGlass()
    stone.material.dispose()
    stone.material = marble(uniforms, plate)
    const group = aureole(uniforms)
    rig.add(stone, group)
    scene.add(darkness(uniforms), rig)
    return {
      render(time, px, py, zoom) {
        const { width, height } = renderer.domElement
        const aspect = width / height
        // A continuous arc, starting near the front. Only the
        // clock drives rotation, so a quick pointer move cannot spin the stone.
        const seconds = time % CYCLE_SECONDS
        const drift = (seconds * 2 * PI) / CYCLE_SECONDS
        const yaw = -0.02 + 0.22 * sin(drift - 0.48)
        const reveal = smoothstep(cos(yaw), -0.24, 0.99)
        const size = max(1.63, 1.3 / aspect) / (zoom * (1 + 0.005 * sin(drift)))
        const anchor = lerp(0.5, min(0.5, max(0.258, 0.445 / aspect)), smoothstep(aspect, 0.86, 1.5))
        const cx = anchor - px * 0.002
        const cy = 0.076 + 0.003 * py - 0.003 * sin(drift * 2)
        camera.left = -size * aspect * cx
        camera.right = size * aspect * (1 - cx)
        camera.top = cy + size / 2
        camera.bottom = cy - size / 2
        camera.updateProjectionMatrix()
        rig.rotation.set(0.018 * sin(drift), yaw, 0, 'YXZ')
        uniforms.clock.value = 3 * sin(drift)
        uniforms.reveal.value = reveal
        uniforms.resolution.value.set(width, height)
        uniforms.focus.value.set(cx, 0.5 + (0.193 - cy) / size)
        glass.render(renderer, scene, camera, seconds)
      },
      dispose() {
        scene.traverse((item) => {
          if (item instanceof T.Mesh || item instanceof T.LineSegments) {
            item.geometry.dispose()
            item.material.dispose()
          }
        })
        glass.dispose()
        releasePlate()
      },
    }
  }
  return { createScene }
}
