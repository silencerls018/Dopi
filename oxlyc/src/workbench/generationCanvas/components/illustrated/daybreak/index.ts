import * as T from 'three'
import type { SceneFactory } from '../types'
import { F, H, W, createMotion, smooth, tau } from './drawing'
import { makeLids, eyelidState } from './eyelids'
import { surface, makeShadows, vertexShader, fragmentShader } from './portrait'
import { makeMotes, makeStrands } from './details'
import { createPetals } from './petals'

const { cos, sin, exp, min, max } = Math
const mix = T.MathUtils.lerp

export const createScene: SceneFactory = (renderer, source) => {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(28, W / H, 10, 8000)
  const uniforms = createMotion()
  // Reset the seed per mount so returning to the canvas never changes the layout.
  let seed = 16937
  function rand() {
    return ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296
  }
  const lids = makeLids()
  const shadows = makeShadows(rand)
  const portrait = new T.Texture(source)
  portrait.anisotropy = 4
  portrait.needsUpdate = true
  const ground = new T.Mesh(
    surface(),
    new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        ...uniforms,
        tex: { value: portrait },
        shadeMap: { value: shadows },
        lidMap: { value: lids.texture },
      },
    }),
  )
  const strands = makeStrands(uniforms, rand)
  const petals = createPetals(scene, camera, rand)
  const motes = makeMotes(uniforms, rand)
  scene.add(ground, strands, motes)
  return {
    render(time, px, py, zoom) {
      const { width: vw, height: vh } = renderer.domElement
      if (!vw || !vh) return
      const t = time % 10,
        phase = t / 10,
        r = phase * tau
      const close = eyelidState(t)
      const pulse = (center: number, width: number) => exp(-(((t - center) / width) ** 2))
      const gx = -12 * pulse(2.81, 0.83) + 9 * pulse(6.57, 1.25) + 2 * sin(5 * r)
      const gy = 4 * pulse(2.68, 1.05) - 3.5 * pulse(6.62, 1.3) + 1.2 * sin(4 * r)
      const dx = 85 * sin(r - 0.42) + 190 * px,
        dy = 47 * sin(2 * r + 0.23) - 128 * py
      // Overscan the textured relief so even at the frame corners the moving
      // arm and the more distant hair never reveal the clear color behind them.
      const zoomIn = zoom * (1.08 + 0.018 * sin(r - 0.32))
      const imageWidth = min(W, (H * vw) / vh) / zoomIn,
        imageHeight = (imageWidth * vh) / vw
      const focus = smooth(1, 1.75, vw / vh)
      const centerX = vw / vh < 0.865 ? 1920 : mix(1440, 1499.5, focus)
      const fx = centerX + dx * 0.126 + px * (1 - 1 / zoom) * 470
      const baseY = mix(950, 843.5, smooth(740, 1560, imageHeight))
      const margin = max(0, (H - imageHeight) * 0.5 - 47)
      const fy = 843.5 + T.MathUtils.clamp(baseY - 843.5 - dy * 0.134 + py * (1 - 1 / zoom) * 320, -margin, margin)
      const left = fx - W / 2 - dx - imageWidth / 2,
        top = H / 2 - fy - dy + imageHeight / 2,
        s = camera.near / F
      camera.position.set(dx, dy, F)
      camera.projectionMatrix.makePerspective(
        left * s,
        (left + imageWidth) * s,
        top * s,
        (top - imageHeight) * s,
        camera.near,
        camera.far,
      )
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      uniforms.clockRad.value = r
      uniforms.wind.value = 13 * sin(2 * r - 0.5) + 6.5 * sin(3 * r - 0.22) + 2.6 * cos(5 * r + 0.73)
      uniforms.looking.value.set(gx + px * 18, gy + py * 9)
      uniforms.motion.value.set(dx, dy)
      uniforms.close.value = close
      lids.pose(close)
      petals.render(phase, renderer)
      motes.material.uniforms.scale.value = vw / 2450
      renderer.render(scene, camera)
    },
    dispose() {
      petals.dispose()
      for (const layer of [ground, motes, strands]) {
        layer.geometry.dispose()
        layer.material.dispose()
      }
      portrait.dispose()
      shadows.dispose()
      lids.texture.dispose()
      scene.clear()
    },
  }
}
