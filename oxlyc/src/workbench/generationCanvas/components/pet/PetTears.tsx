import React from 'react'
import './petTears.css'

const droplet = 'M0 -5C-1 -3 -3 -1 -3 1A3 3 0 0 0 3 1C3 -1 1 -3 0 -5Z'
const star = 'M0 -6L2 -2 6 -1 3 2 3.6 6 0 4 -3.6 6 -3 2 -6 -1 -2 -2Z'

function Dizzy() {
  return <g transform="translate(49 13) rotate(-6)" strokeLinejoin="round">
    <ellipse rx="25" ry="6" fill="none" stroke="#ffe5a3" strokeWidth="1.4" />
    <path d="M-29 3L-38 6 -33 8 -39 14M30 2L38 7 33 8 37 14" fill="none"
      stroke="#ffac74" strokeWidth="2.4" strokeLinecap="round" className="pet-bonk" />
    {['#ffca43', '#cda2ff', '#ffda51'].map((fill, i) =>
      <g key={fill} className="pet-dizzy-star" style={{ animationDelay: `-${i * .4}s` }}>
        <path d={star} stroke="#fff8ec" strokeWidth="1.4" fill={fill} />
        <path d="M-1.6 0L0 -2" fill="none" stroke="#fff9dd" strokeWidth="1.3" strokeLinecap="round" />
      </g>)}
  </g>
}

// Each group starts at the lower eyelid in its own 98px pose.
function Sob() {
  return <>
    <g className="pet-spout">
      <path d="M1 1C-7 -9 -21 -12 -27 2C-29 9 -24 10 -21 6C-16 -2 -12 0 -2 3Q2 4 1 1Z" />
      <path d="M-5 -.5Q-16 -8 -23 .5" fill="none" strokeWidth="1.4" strokeLinecap="round" />
    </g>
    <path className="pet-splash" d={droplet} />
    <circle className="pet-splash" cx="-5" cy="-8" r="1.7" />
  </>
}

function Sniff() {
  return <>
    <path d="M-4 -1Q0 -2 4 -1Q3 2 0 2T-4 -1Z" />
    <path d={droplet} className="pet-teardrop" />
    <path d="M-3 -6L-2 -3 1 -2 -2 -1 -3 2 -4 -1 -7 -2 -4 -3Z" className="pet-tear-glint" fill="white" />
  </>
}

export function PetTears({ kind }: { kind: 'cry' | 'sniff' | 'bump' }) {
  const id = React.useId()
  return <svg aria-hidden="true" data-pet-tears={kind} viewBox="0 0 98 98">
    {kind === 'bump' ? <Dizzy /> : <>
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="#c2f7ff" /><stop offset=".68" stopColor="#65c7ff" /><stop offset="1" stopColor="#97e4ff" />
        </linearGradient>
      </defs>
      <g stroke="#f5ffff" strokeWidth=".9" fill={`url(#${id})`}>
        {kind === 'cry' ? <>
          <g transform="translate(37 42) rotate(-10)"><Sob /></g>
          <g transform="translate(58 37) rotate(-10) scale(-1 1)"><Sob /></g>
        </> : <>
          <g transform="translate(39 43)"><Sniff /></g>
          <g transform="translate(60 40)"><Sniff /></g>
        </>}
      </g>
    </>}
  </svg>
}
