import React from 'react'
import type { PuppyBeat } from './puppyBond'
import './puppyDuet.css'

export function PuppyDuet({ beat, still }: { beat: PuppyBeat; still: boolean }) {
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
    {(beat === 'grab' || beat === 'stroke') && <span className="puppy-sleeve">
      <svg viewBox="0 0 29 20">
        <path d="M15 6Q21 2 21 6Q27 5 27 10Q27 17 15 15" fill="#ffe5d9" stroke="#c89294" strokeWidth="1.1" />
        <path d="M2 3Q8 1 16 5L19 3L17 9L19 13L16 14L16 18Q7 18 2 15" fill="#ede2ff" stroke="#b09bcc" strokeWidth="1.3" />
      </svg>
    </span>}
  </span>
}
