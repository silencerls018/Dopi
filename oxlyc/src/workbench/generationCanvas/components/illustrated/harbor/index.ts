import * as T from 'three'
import { registerSceneFocus } from '../sceneFocus'
import type { SceneFactory } from '../types'
import { addTraffic } from './traffic'
import { cityVertex, cityFragment, bayVertex, bayFragment, rainVertex, rainFragment } from './shaders'

const ASPECT = 1672 / 941
const EYE = 6
const HORIZON = 0.67
const SHORE = 0.693
const DROP_COUNT = 5600

// Project the plate from a neutral camera so that the wharf and the water meet
// at the same position in 3D, including when the viewpoint moves.
function worldAt(target: T.Vector3, x: number, y: number, depth: number) {
  return target.set((x - 0.5) * depth * ASPECT, EYE + (HORIZON - y) * depth, -depth)
}

function shoreline() {
  const { smoothstep, lerp } = T.MathUtils
  const geometry = new T.PlaneGeometry(1, 1, 112, 78)
  const { position, uv } = geometry.attributes
  const point = new T.Vector3()

  for (let i = 0; i < position.count; i++) {
    const x = uv.getX(i)
    const y = (1 - uv.getY(i)) * SHORE
    const left = 1 - smoothstep(x, 0.12, 0.39)
    const right = smoothstep(x, 0.68, 0.93)
    const back = 220 - 125 * Math.max(left, right)
    const near = Math.max(left * smoothstep(y, 0.17, 0.47), right * smoothstep(y, 0.17, 0.56))
    const depth = lerp(back, 42, near) + 9 * (1 - y)
    worldAt(point, x, y, 1 / lerp(1 / depth, (SHORE - HORIZON) / EYE, smoothstep(y, 0.535, SHORE)))
    position.setXYZ(i, point.x, point.y, point.z)
    uv.setXY(i, x, 1 - y)
  }
  return geometry
}

function water() {
  const geometry = new T.PlaneGeometry(1, 1)
  const { position, uv } = geometry.attributes
  const point = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    const atShore = uv.getY(i) === 1
    // Extend only the foreground to avoid exposing the clear color at the pan limits.
    const x = uv.getX(i) + (atShore ? 0 : uv.getX(i) ? 0.09 : -0.09)
    const y = atShore ? SHORE : 1.12
    worldAt(point, x, y, EYE / (y - HORIZON))
    position.setXYZ(i, point.x, 0, point.z)
  }
  return geometry
}

function rain(random: () => number, clock: T.IUniform<number>) {
  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new T.Float32BufferAttribute([-0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 0], 3),
  )
  geometry.setIndex([0, 2, 1, 2, 3, 1])
  const seeds = Float32Array.from({ length: DROP_COUNT * 4 }, random)
  geometry.setAttribute('aSeed', new T.InstancedBufferAttribute(seeds, 4))
  geometry.instanceCount = DROP_COUNT
  const shower = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { uTime: clock },
      vertexShader: rainVertex,
      fragmentShader: rainFragment,
    }),
  )
  // Positions are generated in the vertex shader, not at the source quad.
  shower.frustumCulled = false
  shower.renderOrder = 50
  return shower
}

export const createScene: SceneFactory = (renderer, source) => {
  const camera = new T.PerspectiveCamera(53, ASPECT, 0.12, 540)
  const scene = new T.Scene()
  const clock = { value: 0 }
  let seed = 98345
  function random() {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
  const pixels = Uint8Array.from({ length: 256 * 256 }, () => random() * 256)
  const noise = new T.DataTexture(pixels, 256, 256, T.RedFormat)
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  noise.minFilter = noise.magFilter = T.LinearFilter
  noise.needsUpdate = true
  const image = new T.Texture(source)
  // Both custom fragment shaders work in the plate's original display space.
  image.needsUpdate = true
  const uniforms = { uTime: clock, uScene: { value: image }, uNoise: { value: noise } }
  scene.add(
    new T.Mesh(shoreline(), new T.ShaderMaterial({ uniforms, vertexShader: cityVertex, fragmentShader: cityFragment })),
    new T.Mesh(water(), new T.ShaderMaterial({ uniforms, vertexShader: bayVertex, fragmentShader: bayFragment })),
    rain(random, clock),
  )
  const { updateTraffic, hero } = addTraffic(scene, worldAt)
  const point = new T.Vector3()
  const releaseFocus = registerSceneFocus(renderer.domElement, () =>
    point.setFromMatrixPosition(hero.matrixWorld).project(camera),
  )
  let lastWidth = 0,
    lastHeight = 0,
    lastZoom = 0

  return {
    render(time, x, pointerY, zoom) {
      const { width, height } = renderer.domElement
      if (!width || !height) return
      if (width !== lastWidth || height !== lastHeight || zoom !== lastZoom) {
        lastWidth = width
        lastHeight = height
        lastZoom = zoom
        const aspect = width / height
        const view = Math.min(1, ASPECT / aspect) / (1.045 * zoom)
        const pan = Math.max(0, 1 - aspect / ASPECT) * 0.215
        camera.fov = T.MathUtils.radToDeg(2 * Math.atan(view * 0.5))
        camera.setViewOffset(
          width,
          height,
          (pan * height * ASPECT) / view,
          ((0.5 - HORIZON) * height) / view,
          width,
          height,
        )
      }
      const y = -pointerY
      clock.value = time
      const drift = Math.sin(time * 0.147) * 0.42
      camera.position.set(
        x * 0.57 + drift,
        EYE + y * 0.29 + Math.sin(time * 0.24) * 0.088,
        Math.cos(time * 0.168) * 0.38,
      )
      camera.rotation.set(
        -0.004 * y + 0.0016 * Math.sin(time * 0.24),
        0.004 * x + 0.0025 * Math.sin(time * 0.141),
        0,
        'YXZ',
      )
      updateTraffic(time)
      renderer.render(scene, camera)
    },
    dispose() {
      releaseFocus()
      // The fleet reuses hulls, lights, windows and materials across routes.
      const resources = new Set<{ dispose(): void }>([image, noise])
      scene.traverse((object) => {
        if (!(object instanceof T.Mesh || object instanceof T.Sprite)) return
        if (object instanceof T.InstancedMesh) resources.add(object)
        if (object instanceof T.Sprite && object.material.map) resources.add(object.material.map)
        resources.add(object.geometry)
        resources.add(object.material)
      })
      for (const resource of resources) resource.dispose()
      scene.clear()
    },
  }
}
