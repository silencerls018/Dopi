import type { DecoratedStyle } from './connectionThemes'

// One stable family of variations per connection. Looking up a detail by
// index won't shift the other details when a short wire gains a new leaf.
export function variation(phase: number, index: number) {
  let h = Math.imul(phase * 4294967296 ^ Math.imul(index + 1, 0x9e3779b9), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function smooth(t: number) {
  const u = Math.min(1, Math.max(0, t))
  return u * u * (3 - 2 * u)
}

export function composition(phase: number, length: number, chord: number) {
  // Close ports and tight hairpins leave less room for an off-centre motif.
  // Ease out of a compact composition instead of switching layouts at a zoom.
  const room = smooth((Math.min(length, chord * 1.35) - 20) / 148)
  const spread = .42 * smooth((length - 66) / 245) * room
  const focal = length * (.5 + spread * (variation(phase, 0) - .5))
  return { room, focal, seed: (i: number) => variation(phase, i) }
}

// Shape the actual strand before measuring it, so moving light, branches
// and ornaments all follow the same contour. Keep ports and tangents pinned
// and stay well inside the existing 30-unit interactive path.
export function strokeBend(art: DecoratedStyle, phase: number, span: number) {
  const strength = Math.min(1, span / 270)
  const tilt = phase * 2 * Math.PI
  const drift = variation(phase, 1) * 2 - 1
  const weight = .29 + .42 * variation(phase, 0)
  return (t: number) => {
    const u = t * (1 - t) * 4
    const envelope = u * u * strength
    switch (art) {
      case 'rose': return envelope * (4 * Math.sin(tilt + 11 * t) + 2.3 * Math.cos(tilt + 20 * t))
      case 'sakura': return envelope * (5 * Math.cos(tilt + t * 7) + 1.7 * Math.sin(t * 16))
      case 'crimson': return envelope * (4.8 + 2 * Math.sin(tilt + 8 * t))
      case 'heart': return envelope * (4.6 * Math.sin(tilt + 9 * t) + drift)
      case 'kitten': return envelope * (2 + 5 / (1 + 68 * (t - weight) ** 2))
      case 'orbit': return envelope * (drift * 6 + 2 * Math.cos(t * Math.PI))
      case 'plasma': return envelope * Math.sin(tilt + t * 15) * 2
      case 'plasmaFilm': return 0
      case 'circuit':
      case 'reactor': return 0
    }
  }
}
