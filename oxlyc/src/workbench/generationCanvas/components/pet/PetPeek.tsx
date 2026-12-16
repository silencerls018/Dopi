import React from 'react'
import sheet from '../../../../assets/canvas-pet/lean.webp'
import praise from '../../../../assets/canvas-pet/praise.webp'
import gnaw from '../../../../assets/canvas-pet/gnaw.webp'
import chomp from '../../../../assets/canvas-pet/chomp.webp'
import type { Face } from './petCritic'
import type { VisitFrame } from './petVisits'
import './petPeek.css'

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

// Full-body portraits share the same grip across both 3×2 sheets.
function gnawCell({ phase, face, rise }: VisitFrame): [string, number] {
  if (phase === 'inhale' || (phase === 'open' && face === 'peek')) return [gnaw, 1]
  if (phase === 'open') return [chomp, face === 'stars' ? 2 : face === 'laugh' ? 1 : 0]
  if (phase === 'tug' || phase === 'swallow' || (phase === 'chomp' && face === 'wink')) return [gnaw, 2]
  if (phase === 'chomp') return [chomp, face === 'puff' ? 4 : 3]
  if (phase === 'chew') return [gnaw, 3]
  if (phase === 'nuzzle') return [gnaw, 5]
  if (phase === 'taste') {
    if (face === 'worried') return rise ? [chomp, 5] : [gnaw, 4]
    if (face === 'laugh' || face === 'smug' || face === 'stars') return [gnaw, 5]
    if (face === 'caught') return [gnaw, 0]
    return [gnaw, face === 'blink' ? 2 : 3]
  }
  return [gnaw, phase === 'release' ? 5 : 0]
}

export function PetPeek({ frame }: { frame: VisitFrame }) {
  const { face, edge, duck } = frame
  const top = edge === 'top'
  const celebration = !top && face === 'yes'
  if (frame.phase) {
    const [atlas, cell] = gnawCell(frame)
    // The wide poses close about 18 source pixels higher. Keep the lip
    // on the tooth mark instead of jumping up when the jaw shuts.
    const jaw = atlas === chomp && (cell === 3 || cell === 4) ? 4 : 0
    return <span className="pet-lookout" data-gnaw={frame.phase} data-face={face}
      data-slow-bite={frame.phase === 'chomp' && frame.ms >= 470 || undefined} aria-hidden="true">
      <span className="pet-gnaw-girl" style={{
        backgroundImage: `url("${atlas}")`,
        backgroundPosition: `${cell % 3 * 50}% ${cell < 3 ? 0 : 100}%`,
        '--step': -(frame.rise ?? 0) + 'px',
        '--beat': frame.ms + 'ms',
        '--jaw': jaw + 'px',
      } as React.CSSProperties} />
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
