import React from 'react'
import './petAccents.css'

export type PetAccent = 'butterfly' | 'music' | 'flash' | 'dream' | 'sprinkle' | 'confetti'

const star = 'M0 -7Q1 -1 5 0Q1 1 0 7Q-1 1 -5 0Q-1 -1 0 -7Z'

function Butterfly() {
  const blue = React.useId()
  return <g className="pet-butterfly" strokeLinecap="round">
    <defs>
      <linearGradient id={blue} x1="0" y1="1" x2=".65" y2="0">
        <stop stopColor="#756adf" /><stop offset=".6" stopColor="#52d8fb" /><stop offset="1" stopColor="#e4ffff" />
      </linearGradient>
    </defs>
    <g className="pet-butterfly-wings">
      {[1, -1].map(sign => <g key={sign} transform={`scale(${sign} 1)`}>
        <path d="M0 0C2 -6 10 -8 8 -3Q7 0 4 .8C8 4 2 7 0 1Z" stroke="#414186" strokeWidth=".8" fill={`url(#${blue})`} />
        <path d="M2 -.8Q3 -2.6 5 -3" stroke="white" strokeWidth=".7" fill="none" />
        <circle cx="6.6" cy="-4" r=".85" fill="white" />
        <circle cx="3.3" cy="2.5" r=".75" fill="#ffe7f2" />
      </g>)}
    </g>
    <path d="M-2 -4Q0 -3 0 0Q0 -3 2 -4" stroke="#49335d" strokeWidth=".7" fill="none" />
    <ellipse cy=".5" rx=".9" ry="2.7" fill="#45396e" />
  </g>
}

function Music() {
  const single = 'M2 -6L7 -4V-1L3 -3V4A3.6 2.8 -25 1 1 1 1V-6Z'
  const pair = 'M-5 -5L6 -7V3A3.3 2.6 -25 1 1 4 .5V-3L-3 -1V5A3.3 2.6 -25 1 1 -5 2.5Z'
  return <g fill="#ff9fc7" stroke="#774f90" strokeWidth=".85" strokeLinejoin="round">
    <path className="pet-chime" d={pair} />
    <path className="pet-chime" d={single} fill="#ccadff" />
    <path className="pet-chime" d={single} fill="#b792f2" />
    <path className="pet-chime" d={pair} />
  </g>
}

function Flash() {
  const gold = React.useId()
  return <>
    <defs>
      <radialGradient id={gold}>
        <stop stopColor="#fff" /><stop offset=".32" stopColor="#ffed97" /><stop offset="1" stopColor="#ffbd6c" stopOpacity="0" />
      </radialGradient>
    </defs>
    <path className="pet-viewfinder" fill="none" stroke="#ffe490" strokeLinecap="round" strokeWidth="2.2"
      d="M5 27V20Q5 15 10 15H17M81 15H88Q93 15 93 20V27M93 70V77Q93 82 88 82H81M17 82H10Q5 82 5 77V70" />
    <g className="pet-flash">
      <circle r="22" fill={`url(#${gold})`} />
      <path d="M-16 0Q-2 -1 -12 -10Q-1 -3 0 -17Q1 -3 12 -10Q2 -1 16 0Q2 1 11 10Q1 2 0 15Q-1 2 -11 10Q-2 1 -16 0" fill="#fffef7" />
    </g>
  </>
}

export function GardenBunny() {
  const pink = React.useId()
  return <svg aria-hidden="true" focusable="false" data-pet-bunny="" viewBox="0 0 36 40" fill={`url(#${pink})`}
    stroke="#995f78" strokeWidth=".9" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <radialGradient id={pink} cx=".4" cy=".28" r=".78">
        <stop stopColor="#fffaf6" /><stop offset=".64" stopColor="#ffdfeb" /><stop offset="1" stopColor="#ef9dbf" />
      </radialGradient>
    </defs>
    <ellipse cx="18" cy="36" rx="13" ry="2" fill="#492646" opacity=".28" stroke="none" />
    <ellipse cx="18" cy="29" rx="9" ry="8" />
    <ellipse cx="11" cy="34" rx="4" ry="3" /><ellipse cx="25" cy="34" rx="4" ry="3" />
    <g className="pet-bunny-ears">
      <path d="M10 17C-4 -2 13 -6 16 15M19 15C23 -6 41 0 26 17" />
      <path d="M12 13 8 6M24 13 28 6" stroke="#ef96b7" strokeWidth="2.8" />
    </g>
    <path d="M5 22C5 6 31 6 31 22C31 34 5 34 5 22Z" />
    <path d="M10 24H12M24 24H26" stroke="#ff91ae" strokeWidth="2.5" />
    <path className="pet-bunny-eyes" d="M13 20V21M23 20V21" stroke="#573953" strokeWidth="2.2" />
    <path d="M16 24Q18 27 20 24M17 22h2" fill="none" stroke="#693952" />
    <path fill="#b49cfa" d="M18 31Q9 25 13 34L18 32L23 34Q27 25 18 31Z" />
  </svg>
}

function Dream() {
  return <g className="pet-dream-cloud" stroke="#a592df" strokeWidth="1" fill="#f1ecff" fillOpacity=".96">
    <circle cx="27" cy="45" r="2" />
    <circle cx="18" cy="39" r="3.5" />
    <circle cx="10" cy="18" r="15" />
    <path d="M-.5 13Q1 8 5 7" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
    <g className="pet-dream-bunny">
      <path fill="#fffdfb" stroke="#775580"
        d="M4 16C-4 5 5 1 8 14H12C15 1 24 5 16 16C22 24 17 28 10 28S-2 24 4 16Z" />
      <path stroke="#f9a6bc" strokeWidth="1.7" strokeLinecap="round" d="M5 10L6 13M15 10L14 13M4 23H5.5M14.5 23H16" />
      <path stroke="#684165" strokeLinecap="round" d="M6 20V21M14 20V21M9 23Q10 25 11 23" fill="none" />
    </g>
  </g>
}

function Sprinkle() {
  return <>
    <g fill="#8eddfc" stroke="#478fba" strokeWidth=".75">
      {[0, 1, 2, 3].map(i => <path key={i} className="pet-water-drop" d="M0 -4Q5 3 0 3T0 -4Z" />)}
    </g>
    <g className="pet-sprout" stroke="#498261" strokeWidth="1" strokeLinejoin="round">
      <path d="M0 0Q2 -8 -2 -15" fill="none" />
      <path d="M0 -5Q-9 -4 -11 -13Q-2 -13 0 -5" fill="#b1ef88" />
      <path d="M0 -8Q2 -16 10 -15Q8 -7 0 -8" fill="#87dca1" />
      <g className="pet-bud">
        <path d="M-2 -17C-7 -25 -12 -14 -5 -14C-11 -8 0 -7 -2 -13C4 -8 7 -17 1 -16C6 -23 -2 -23 -2 -17Z"
          fill="#ffabc6" stroke="#be739c" />
        <circle cx="-2" cy="-15" r="2.3" fill="#ffe88c" stroke="none" />
      </g>
    </g>
  </>
}

function Confetti() {
  return <g strokeWidth=".5" stroke="#955e96">
    {[0, 1].map(side => <g key={side} transform={side ? 'translate(98 0) scale(-1 1)' : undefined}>
      <path className="pet-salute" d={star} fill="#ffe286" />
      <rect className="pet-salute" fill={side ? '#83e5e8' : '#ff96b6'} x="-2" y="-4" width="4" height="8" rx="1" />
      <path className="pet-salute" d={star} fill={side ? '#ffacca' : '#bcafff'} />
      <path className="pet-salute" d="M-3 -5C7 -2 -7 2 3 5" stroke={side ? '#dcacfe' : '#78dcda'} strokeWidth="2" fill="none" />
    </g>)}
  </g>
}

const art = { butterfly: Butterfly, music: Music, flash: Flash, dream: Dream, sprinkle: Sprinkle, confetti: Confetti }

// Keep the same element while its actor changes pose so the flight path continues.
export function PetAccents({ kind }: { kind: PetAccent }) {
  const Art = art[kind]
  return <svg aria-hidden="true" focusable="false" data-pet-accent={kind} viewBox="0 0 98 98">
    <Art />
  </svg>
}
