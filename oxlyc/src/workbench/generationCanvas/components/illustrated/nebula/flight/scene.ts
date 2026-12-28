import * as T from 'three'
import type { buildField } from './data'
import { cruiseProgress, flightPose } from './path'
import { quadVertex, marchFragment, resolveFragment, displayFragment, starsVertex, starsFragment } from './shaders'

export function createVolumeScene(renderer: T.WebGLRenderer, field: Awaited<ReturnType<typeof buildField>>) {
  const { fields, stars, shift } = field
  const cam = new T.PerspectiveCamera(39, 1, 0.005, 100)
  const scene = new T.Scene()
  const global = {
    shape: { value: fields[0] },
    illumination: { value: fields[1] },
    embers: { value: fields[2] },
    young: { value: fields[3] },
    noiseField: { value: fields[4] },
    shift: { value: shift },
    eye: { value: cam.position },
    basis: { value: new T.Matrix3() },
    lens: { value: new T.Vector3() },
    lastVP: { value: new T.Matrix4() },
    temporal: { value: 0 },
    sampleOffset: { value: new T.Vector2() },
    pixel: { value: new T.Vector2() },
    instant: { value: 0 },
    stride: { value: 1.25 },
  }
  const target = () =>
    new T.WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
    })
  const rays = target(),
    buffers = [target(), target()]
  const layer = {
    ...global,
    rays: { value: rays.texture },
    history: { value: buffers[1].texture },
    image: { value: buffers[0].texture },
  }
  function shader(vertexShader: string, fragmentShader: string) {
    return new T.RawShaderMaterial({
      uniforms: layer,
      vertexShader,
      fragmentShader,
      glslVersion: T.GLSL3,
      depthWrite: false,
      depthTest: false,
    })
  }
  const march = shader(quadVertex, marchFragment),
    resolve = shader(quadVertex, resolveFragment),
    display = shader(quadVertex, displayFragment)
  const starMaterial = shader(starsVertex, starsFragment)
  starMaterial.transparent = true
  starMaterial.blending = T.AdditiveBlending
  const triangle = new T.BufferGeometry()
  triangle.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const plane = new T.Mesh(triangle, march)
  plane.frustumCulled = false
  const stellar = new T.Points(stars, starMaterial)
  stellar.frustumCulled = false
  scene.add(plane, stellar)
  let counter = 0,
    previous = -10,
    lastZoom = 1
  const lastPosition = new T.Vector3()
  function render(time: number, mx: number, my: number, zoom: number, quality = 1) {
    const { width: w, height: h } = renderer.domElement
    const crisp = quality > 1.1
    const progress = cruiseProgress(time)
    const pose = flightPose(progress, mx, my, zoom)
    const fov = pose.tan * Math.min(1, (2.12 * h) / w)
    cam.aspect = w / h
    cam.fov = T.MathUtils.radToDeg(2 * Math.atan(fov))
    cam.position.fromArray(pose.eye)
    cam.lookAt(pose.target[0], pose.target[1], pose.target[2])
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    global.basis.value.setFromMatrix4(cam.matrixWorld)
    global.lens.value.set(w / h, fov, h)
    global.instant.value = time
    // Trace within a bounded budget, then reproject radiance onto the native output grid.
    const ratio = Math.min(1, Math.sqrt(1680000 / (w * h)) * quality)
    const rw = Math.ceil(w * ratio),
      rh = Math.ceil(h * ratio)
    const reset =
      rw !== rays.width ||
      rh !== rays.height ||
      Math.abs(time - previous) > 0.22 ||
      lastPosition.distanceTo(cam.position) > 0.048 ||
      Math.abs(zoom - lastZoom) > 0.08 ||
      crisp
    const i = counter % 2
    if (rw !== rays.width || rh !== rays.height || buffers[0].width !== w || buffers[0].height !== h) {
      rays.setSize(rw, rh)
      for (const b of buffers) b.setSize(w, h)
    }
    global.pixel.value.set(1 / rw, 1 / rh)
    global.temporal.value = reset ? 0 : 0.58
    global.sampleOffset.value.set(0, 0)
    if (!reset) global.sampleOffset.value.set((((counter * 3) % 8) - 3.5) * 0.077, (((counter * 5) % 7) - 3) * 0.094)
    global.stride.value = crisp ? 0.76 : quality > 0.7 ? 1.18 : 1.46
    stellar.visible = false
    plane.material = march
    renderer.setRenderTarget(rays)
    renderer.render(scene, cam)
    plane.material = resolve
    layer.history.value = buffers[1 - i].texture
    renderer.setRenderTarget(buffers[i])
    renderer.render(scene, cam)
    plane.material = display
    layer.image.value = buffers[i].texture
    global.pixel.value.set(1 / w, 1 / h)
    stellar.visible = true
    renderer.setRenderTarget(null)
    renderer.render(scene, cam)
    global.lastVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    lastPosition.copy(cam.position)
    lastZoom = zoom
    previous = time
    counter++
  }
  return {
    render,
    dispose() {
      for (const f of fields) f.dispose()
      triangle.dispose()
      stars.dispose()
      for (const m of [march, resolve, display, starMaterial]) m.dispose()
      for (const t of [rays, ...buffers]) t.dispose()
      scene.clear()
    },
  }
}
