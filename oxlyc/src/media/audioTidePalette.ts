import { TIDE_PALETTES, type TidePalette } from '../../resources/music-workbench/local-player/ui/strip.mjs'

// A stable, pseudo-random draw per clip. Never seed with render order, layout,
// display name or a temporary URL. No palette fields are needed in old projects.
export function audioTidePalette(identity: string): TidePalette {
  let hash = 2166136261
  for (let i = 0; i < identity.length; i++) {
    hash = Math.imul(hash ^ identity.charCodeAt(i), 16777619)
  }
  hash ^= hash >>> 16
  return TIDE_PALETTES[(hash >>> 0) % TIDE_PALETTES.length]
}
