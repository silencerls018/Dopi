import type { CSSProperties } from 'react'
import friends from '../../../../assets/canvas-pet/puppy-friends.webp'
import { contactMs, type PuppyBeat, type PuppyContact } from './puppyBond'
import './puppyDuet.css'

// Each kneeling pose has a planted knee and a real reaching arm. The sleeve
// and the body use complementary regions of that same drawing.
export function PuppyPartner({ beat, size }: { beat: PuppyContact; size: number }) {
  return <span className="canvas-pet-sprite puppy-partner" data-pose={beat} aria-hidden="true"
    style={{ width: size, height: size, '--friends': `url("${friends}")`, '--contact': contactMs[beat] + 'ms' } as CSSProperties}>
    <span className="puppy-kneel">
      <i className="puppy-knees" />
      {beat !== 'boop' && <i className="puppy-reach" />}
    </span>
  </span>
}

export function PuppyDuet({ beat, still }: { beat: PuppyBeat; still: boolean }) {
  if (beat === 'grab') return null
  const duration = beat in contactMs ? contactMs[beat as PuppyContact] : undefined
  if (duration) return <span className="puppy-duet" aria-hidden="true" data-beat={beat} data-still={still || undefined}>
    <svg className="puppy-spark" viewBox="0 0 32 32" style={{ animationDuration: duration + 'ms' }}>
      {beat === 'five' ? <path d="M15 12L12 4M20 14L25 8M22 19L30 18" fill="none" strokeWidth="3" strokeLinecap="round" stroke="#ffdb77" />
        : <path d="M16 26C-3 15 8 1 16 11C24 1 35 15 16 26Z" fill="#ff849e" stroke="#fff5ed" strokeWidth="2" />}
    </svg>
  </span>
  return <span className="puppy-duet" data-beat={beat} data-still={still || undefined} aria-hidden="true">
    {(beat === 'miss' || beat === 'mad') && <svg className="puppy-huff" viewBox="0 0 30 30">
      <path d="M12 4Q13 13 4 12M18 4Q17 13 26 12M12 26Q13 17 4 18M18 26Q17 17 26 18"
        stroke="#fff9ef" strokeLinecap="round" strokeWidth="5.8" fill="none" />
      <path d="M12 4Q13 13 4 12M18 4Q17 13 26 12M12 26Q13 17 4 18M18 26Q17 17 26 18"
        stroke="#ff6256" strokeLinecap="round" strokeWidth="3" fill="none" />
    </svg>}
    {beat === 'kick' && <svg className="puppy-pop" viewBox="0 0 42 42">
      <path d="M21 1L26 15L40 8L32 22L41 31L26 29L23 40L16 28L3 34L10 21L1 11L16 14Z"
        fill="#ffda7b" stroke="#fff9ee" strokeLinejoin="round" strokeWidth="2" />
      <path d="M23 10L28 13L22 23L19 22ZM19 25a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5" fill="#fa8263" />
    </svg>}
  </span>
}
