import type { demoSettings } from '../../../../vendor/react-bits/demoSettings'
import type { LightScene } from './preferences'

// Keep the upstream palettes and geometry. Components integrate different clocks:
// use their speed and force controls so a slower scene doesn't delay input or change timers.
type Overrides = {
  [Mode in LightScene]: Partial<Record<keyof (typeof demoSettings)[Mode], number | boolean>>
} & { aurora: { interactionStrength: number } }

export const canvasMotion = {
  aurora: { speed: 0.65, interactionStrength: 0.45 },
  hyperspeed: { speed: 0.6, steer: 0.12, boost: 1.4, boostFov: 98 },
  silk: { speed: 3.2, interactionStrength: 0.35 },
  particles: { speed: 0.065, particleHoverFactor: 0.35 },
  liquidEther: { autoSpeed: 0.34, mouseForce: 12, cursorSize: 78 },
  dotGrid: { proximity: 100, strength: 0.38, bounce: 0, returnDuration: 0.95, swell: 0.35, stretch: 0.2 },
  iridescence: { speed: 0.65, amplitude: 0.035, stir: 0.17, sheen: 0.15 },
  threads: { speed: 0.4 },
  lightRays: { raysSpeed: 0.65, mouseInfluence: 0.035, cursorShadow: false },
  // Star travel multiplies speed by starSpeed. Skip the initial warp on a work surface.
  galaxy: { speed: 0.8, starSpeed: 0.4, rotationSpeed: 0.06, repulsionStrength: 0.5, intro: false },
} satisfies Overrides
