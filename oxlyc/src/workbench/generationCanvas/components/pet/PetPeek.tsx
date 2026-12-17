import React from 'react'
import sheet from '../../../../assets/canvas-pet/lean.webp'
import praise from '../../../../assets/canvas-pet/praise.webp'
import kitten from '../../../../assets/canvas-pet/cat-bite.webp'
import type { Face } from './petCritic'
import type { VisitFrame } from './petVisits'
import type { PetHideout } from './petHideout'
import type { PeekPhase } from './petStories'
import { PetSprite } from './PetSprite'
import { PET_SIZE } from './petStage'
import './petPeek.css'
import './petHideout.css'

// Each side pose grips the edge at x=371 in a 418px square. The columns
// are spaced by 392px, the rows by 418. No horizontal cut across her hair.
const cells: Record<Face, number> = {
  peek: 0, blink: 1, inspect: 2, wow: 3, stars: 3, smug: 4, laugh: 5,
  caught: 6, puff: 7, worried: 8, yes: 9, wink: 10,
}

function sprite(face: Face, top: boolean): React.CSSProperties {
  const index = cells[face]
  if (top || index >= 9) {
    const smile = top ? ['blink', 'smug', 'laugh', 'stars', 'wink', 'yes'].includes(face) : face === 'wink'
    return { backgroundImage: `url("${praise}")`, backgroundPosition: `${smile ? 100 : 0}% ${top ? 100 : 0}%`, backgroundSize: '200%' }
  }
  return {
    backgroundImage: `url("${sheet}")`,
    backgroundPosition: `${index % 3 * 392 / 836 * 100}% ${Math.floor(index / 3) * 50}%`,
  }
}

// The hands stay on the rim while her face moves behind it. Share the
// portraits used for a node visit, without the full-body walking rig.
export function PetHideAndSeek({ edge, phase, caught }: {
  edge: PetHideout['edge']
  phase: PeekPhase
  caught: boolean
}) {
  const vertical = edge === 'top' || edge === 'bottom'
  const face = phase === 'blink' ? 'blink' : phase === 'found' ? (caught ? 'caught' : 'laugh') : 'peek'
  const portrait = sprite(vertical && face === 'blink' ? 'laugh' : face, vertical)
  const fingers = sprite('peek', vertical)
  return <span className="pet-hideout" data-pet-hideout={phase} aria-hidden="true">
    <span className="pet-hideout__turn">
      <span className="pet-hideout__mask">
        <span className="pet-hideout__portrait" style={portrait} />
      </span>
      <span className="pet-hideout__hands"><i style={fingers} /><i style={fingers} /></span>
    </span>
    {(phase === 'tuck' || phase === 'exit') && <span className="pet-hideout__pass">
      <PetSprite pose={phase === 'tuck' ? 'idle' : 'wave'} size={PET_SIZE} />
    </span>}
  </span>
}

function gnawCell({ phase, face, jaw }: VisitFrame) {
  // Only the upper row has a continuous illustrated lip and two fangs.
  // The lower row is for reactions once she lets go of the card.
  if (jaw === 'smile' || phase === 'inhale') return 2
  if (jaw === 'focused' || phase === 'climb') return 1
  if (phase === 'swallow') return 3
  if (phase === 'dash' || face === 'puff') return 4
  if (face === 'worried') return 5
  if (phase === 'taste' && (face === 'laugh' || face === 'smug' || face === 'blink')) return 3
  return 0
}

export function PetPeek({ frame }: { frame: VisitFrame }) {
  const { face, edge, duck } = frame
  const top = edge === 'top'
  const celebration = !top && face === 'yes'
  if (frame.phase) {
    const cell = gnawCell(frame)
    const from = frame.dashFrom
    return <span className="pet-lookout" data-gnaw={frame.phase} data-face={face}
      data-flurry={frame.flurry || undefined} data-slow-bite={frame.phase === 'chomp' && frame.ms >= 470 || undefined}
      aria-hidden="true" style={{
        '--step': -(frame.rise ?? 0) + 'px',
        '--beat': frame.ms + 'ms',
        '--takeoff-x': (from?.x ?? 0) + 'px',
        '--takeoff-y': (from?.y ?? 0) + 'px',
      } as React.CSSProperties}>
      {from && <span className="pet-cat-dash" style={{ rotate: Math.atan2(from.y, from.x) + 'rad',
        width: Math.min(176, Math.hypot(from.x, from.y)) }}><i /><i /><i /></span>}
      <span className="pet-cat-edge" data-jaw={frame.jaw} style={{
        '--cat-sheet': `url("${kitten}")`,
        '--cat-position': `${cell % 3 * 50}% ${cell < 3 ? 0 : 100}%`,
        '--cat-centre': [282, 273, 261][cell % 3] * 116 / 512 + 'px',
      } as React.CSSProperties}>
        <span className="pet-cat-mask"><span className="pet-gnaw-girl" /></span>
        {frame.jaw && <span className="pet-gnaw-girl pet-cat-lip" />}
        <span className="pet-cat-paw" /><span className="pet-cat-paw" />
      </span>
    </span>
  }
  return <span className="pet-lookout" aria-hidden="true" data-face={face} data-duck={duck || undefined}>
    <span className="pet-lookout__mask">
      <span className="pet-lookout__girl" style={sprite(face, top)}>
        {celebration && <span className="pet-lookout__thumb" />}
      </span>
    </span>
    {celebration && <svg className="pet-lookout__ta-da" viewBox="0 0 40 48" fill="none">
      <path d="M29 14 21 3M18 23 4 18M17 33 7 38" stroke="#9a5235" strokeWidth="6" strokeLinecap="round" />
      <path d="M29 14 21 3M18 23 4 18M17 33 7 38" stroke="#ffe987" strokeWidth="4" strokeLinecap="round" />
      <path d="M35 29Q35 36 40 37Q35 38 35 46Q34 38 29 37Q34 36 35 29" fill="#fffbd3" />
    </svg>}
    {['wow', 'caught', 'puff', 'stars', 'worried'].includes(face) &&
      <span className="pet-lookout__mark">{face === 'puff' ? '…' : face === 'stars' ? '✦' : face === 'worried' ? '?' : '!'}</span>}
  </span>
}
