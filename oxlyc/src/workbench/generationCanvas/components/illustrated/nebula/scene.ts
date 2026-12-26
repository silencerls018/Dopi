import * as T from 'three'
import type { SceneFactory } from '../types'
import { nebulaCameraDepth } from './camera'
import { volumeVertex, volumeFragment, starVertex, starFragment } from './shaders'

// Vesper emission/transmission grid in the reference camera frustum, with
// pre-integrated world-space cells. Every frame projects a new ray through the grid.
// Each z sample is a cell integral. Interpolating two z slices would count it twice.
export const createNebulaScene: SceneFactory = (renderer, source) => {
  const layerW = 1024,
    layerH = 576,
    layers = 16
  const staging = document.createElement('canvas')
  staging.width = layerW
  staging.height = layerH
  const ctx = staging.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('Volume decode unavailable')
  if (source.naturalWidth !== layerW * 4 || source.naturalHeight !== layerH * 4) throw Error('Invalid volume')
  const texels = new Uint8Array(layerW * layerH * layers * 4)
  ctx.globalCompositeOperation = 'copy'
  for (let z = 0; z < layers; z++) {
    ctx.drawImage(source, (z % 4) * layerW, (z >> 2) * layerH, layerW, layerH, 0, 0, layerW, layerH)
    texels.set(ctx.getImageData(0, 0, layerW, layerH).data, layerW * layerH * z * 4)
  }
  staging.width = staging.height = 0
  const volume = new T.DataArrayTexture(texels, layerW, layerH, layers)
  volume.minFilter = volume.magFilter = T.LinearFilter
  volume.needsUpdate = true
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(36, 1, 0.05, 16)
  const uniforms = {
    field: { value: volume },
    eye: { value: camera.position },
    basis: { value: new T.Matrix3() },
    lens: { value: new T.Vector3() },
    time: { value: 0 },
  }
  function program(vertexShader: string, fragmentShader: string) {
    return new T.RawShaderMaterial({
      glslVersion: T.GLSL3,
      uniforms,
      vertexShader,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    })
  }
  const fog = program(volumeVertex, volumeFragment)
  const stars = program(starVertex, starFragment)
  stars.blending = T.AdditiveBlending
  stars.transparent = true
  const values: number[] = []
  let seed = 317
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (const [x, y, z, r, R, G, B] of [
    [-0.746, 0.117, -0.01, 135, 0.49, 0.82, 1.15],
    [-0.604, 0.042, 0.045, 168, 1, 1.15, 1.42],
    [-0.512, 0.166, -0.072, 103, 1.2, 0.89, 0.52],
    [-0.451, 0.062, 0.06, 72, 0.41, 0.68, 1.22],
    [0.206, -0.224, 0.328, 68, 1.42, 0.26, 0.06],
    [0.831, -0.075, 0.343, 53, 1.1, 0.46, 0.21],
    [0.675, -0.454, 0.437, 42, 1, 0.49, 0.15],
    [1.05, 0.223, 0.224, 39, 0.98, 0.39, 0.12],
    [-0.93, -0.411, -0.595, 61, 0.38, 0.62, 1],
    [-1.03, 0.585, -0.33, 46, 0.95, 0.55, 0.33],
  ]) {
    values.push(x, y, z, r, R, G, B, random() * 6.28)
  }
  for (let i = 0; i < 3740; i++) {
    const z = i < 2700 ? random() * 1.94 - 1.04 : random() * 1.66 + 0.14
    const a = 0.11 + 0.55 * random() ** 7
    const warm = random() < 0.57
    values.push(
      (random() - 0.5) * 3.6,
      (random() - 0.5) * 2.4,
      z,
      1.3 + random() ** 6 * 3.6,
      a * (warm ? 1 : 0.65),
      a * 0.86,
      a * (warm ? 0.69 : 1),
      random() * 6.28,
    )
  }

  const tri = new T.BufferGeometry()
  tri.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const mist = new T.Mesh(tri, fog)
  mist.frustumCulled = false
  const points = new T.BufferGeometry()
  const sources = new T.InterleavedBuffer(new Float32Array(values), 8)
  points.setAttribute('position', new T.InterleavedBufferAttribute(sources, 3, 0))
  points.setAttribute('radius', new T.InterleavedBufferAttribute(sources, 1, 3))
  points.setAttribute('tint', new T.InterleavedBufferAttribute(sources, 4, 4))
  const constellation = new T.Points(points, stars)
  constellation.frustumCulled = false
  scene.add(mist, constellation)

  return {
    render(t, mx, my, _scale, viewportZoom) {
      const { width: w, height: h } = renderer.domElement
      const x = 0.218 * Math.sin(0.119 * t) + 0.039 * mx
      const y = 0.076 * Math.sin(0.098 * t) - 0.029 * my
      const z = nebulaCameraDepth(t, viewportZoom)
      camera.position.set(x, y, z)
      camera.lookAt(
        0.124 * Math.sin(0.119 * t) - 0.014 * Math.sin(0.067 * t) + 0.0095 * mx,
        0.043 * Math.sin(0.11 * t) - 0.008 * my,
        0,
      )
      camera.aspect = w / h
      const tan = 0.34 * Math.min(1, (16 * h) / (9 * w))
      camera.fov = T.MathUtils.radToDeg(2 * Math.atan(tan))
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      uniforms.time.value = t * 0.67
      uniforms.basis.value.setFromMatrix4(camera.matrixWorld)
      uniforms.lens.value.set(w / h, tan, (h * 0.34) / tan)
      renderer.render(scene, camera)
    },
    dispose() {
      tri.dispose()
      points.dispose()
      fog.dispose()
      stars.dispose()
      volume.dispose()
      scene.clear()
    },
  }
}
