import { preference } from '../canvasPreference'

export const LIGHT_SCENES = [
  'aurora', 'hyperspeed', 'silk', 'particles', 'liquidEther',
  'dotGrid', 'iridescence', 'threads', 'lightRays', 'galaxy',
] as const
export type LightScene = typeof LIGHT_SCENES[number]
export type LightSettings = { brightness: number; follow: boolean }
const defaults: LightSettings = { brightness: 45, follow: false }

export function isLightScene(mode: string): mode is LightScene {
  return LIGHT_SCENES.some(value => value === mode)
}

export function lightPoster(mode: LightScene) {
  return './canvas-scenes/light/' + mode + '.webp'
}

// Independent keys keep adjustments local to the chosen scene, including across windows.
// The project and the original canvas-appearance.v1 record need no migration.
function createSettings(mode: LightScene) {
  const key = 'oxlyc.canvas-light.v1.' + mode
  return {
    brightness: preference<number>(key + '.brightness', defaults.brightness, raw => {
      const n = Number(raw)
      if (!raw.trim() || !Number.isFinite(n)) return
      return Math.max(0, Math.min(100, Math.round(n)))
    }),
    follow: preference<boolean>(key + '.follow', defaults.follow, raw =>
      raw === 'true' ? true : raw === 'false' ? false : undefined),
  }
}

const settings = new Map(LIGHT_SCENES.map(mode => [mode, createSettings(mode)]))

export function useLightSettings(mode: LightScene): LightSettings {
  const options = settings.get(mode)!
  return { brightness: options.brightness.useValue(), follow: options.follow.useValue() }
}

export function setLightSettings(mode: LightScene, patch: Partial<LightSettings>) {
  const options = settings.get(mode)!
  if (patch.brightness !== undefined) options.brightness.set(patch.brightness)
  if (patch.follow !== undefined) options.follow.set(patch.follow)
}

export function resetLightSettings(mode: LightScene) {
  setLightSettings(mode, defaults)
}
