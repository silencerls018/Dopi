import React from 'react'
import { contactMs, type PuppyContact } from './puppyBond'
import './puppySprite.css'
import './puppyContact.css'

export type PuppyPose = PuppyContact | 'idle' | 'lie' | 'sleep' | 'eat' | 'sit' | 'walk' | 'run' | 'jump' |
  'lick' | 'pat' | 'fetch' | 'mark' | 'bite' | 'sniff' | 'shake' | 'roll' | 'bow' | 'caught' | 'cry'

const ink = '#17131b'
const snow = '#fffefd'
const shade = '#eeeaf1'
const cheek = '#ffa3b3'

function SoftEars({ crying }: { crying: boolean }) {
  return <g className="pup-head">
    <g className="pup-droop">
      <path d="M25 17C17 7 10 14 6 21C3 27 7 30 13 28L22 25" />
      <path d="M17 17Q8 19 8 26L14 23Z" fill="#fbd3d8" stroke="none" />
    </g>
    <path d="M13 24C18 13 34 10 46 18Q55 25 52 37Q48 44 32 45Q17 46 11 40Q5 35 13 24Z" />
    <g className="pup-droop">
      <path d="M40 16C50 9 60 19 59 32C58 40 53 39 49 33L44 23" />
      <path d="M50 25Q57 30 55 35Q52 34 50 25" fill="#ffd8dc" stroke="none" />
    </g>
    <g stroke="none">
      <path d="M14 23Q17 23 19 20M32 20Q34 23 38 23" stroke={ink} strokeWidth="1.7" fill="none" />
      <ellipse fill={cheek} cx="14" cy="33" rx="3.1" ry="1.5" />
      <ellipse fill={cheek} cx="39" cy="33" rx="3.3" ry="1.6" />
      {[17.5, 34].map(x => <g key={x} transform={`translate(${x} 28)`}>
        <ellipse fill={ink} ry="3.7" rx="3.15" />
        <circle cx="-1" cy="-1.5" r="1.22" />
        <circle cx="1" cy="1.2" r=".72" />
        {crying && <g className="pup-teardrop">
          <path d="M0 1Q-6 7-2 9.7Q1 12 3.3 8Q4.5 5 0 1Z" fill="#7bd9fa" stroke="#4069a1" strokeWidth="1.1" />
          <path d="M-1 5Q-2 6-1.5 7" fill="none" stroke="white" strokeWidth="1.45" />
        </g>}
      </g>)}
      <path d="M22 30Q22 28 25 28.5Q29 29 25 31.4Q23 32 22 30" fill={ink} />
      {crying ? <path d="M20 37Q24 31 29 37Q28 39 24 38Q20 39 20 37Z"
        stroke={ink} fill="#f68b93" strokeWidth="1.8" className="pup-whimper" />
        : <ellipse cx="24.5" cy="36.5" rx="2.3" ry="2.9" fill="#fe9f99" stroke={ink} strokeWidth="1.9" />}
    </g>
    {!crying && <g>
      <path d="M10 28Q3 25 8 16Q13 11 17 15Q21 19 14 24M41 24Q36 16 42 14Q52 12 50 28" />
      <path d="M11 16L10 18M14 17L13 19M42 17L43 19M46 17L47 19" stroke="#bca7b6" strokeWidth="1.2" />
    </g>}
  </g>
}

function PuppyFace({ pose }: { pose: PuppyPose }) {
  if (pose === 'caught' || pose === 'cry') return <SoftEars crying={pose === 'cry'} />
  const sleepy = pose === 'sleep'
  const happy = pose === 'pat' || pose === 'roll' || pose === 'jump' || pose === 'lick' || pose === 'eat' || pose === 'stroke'
  const squint = pose === 'bite' || pose === 'shake'
  const smelling = pose === 'sniff' || pose === 'eat'
  const busy = smelling || sleepy || pose === 'lie' || pose === 'fetch' || pose === 'bite' || pose === 'stroke'
  const reaching = pose === 'lick' || pose === 'bite'
  const look = smelling ? 'translate(-1.4 2)' : reaching ? 'translate(-.6 -1.3)' : undefined

  return <g className="pup-head">
    {/* The cheek overlaps the base of the ear so its seam stays closed while flapping. */}
    <g className="pup-far-ear">
      <path d="M14 24C14 20 11 15 16 9L20 4C23.8-.5 28 2.5 27 10L27 19" />
      <path fill="#ffe6e6" stroke="none" d="M16.8 17Q16 13 21 8T24 15Z" />
    </g>
    <path d="M14 22Q14 19 19 16Q26 12.8 36 14.4Q47 16 51 27C57 39 45 43 34 44Q18 47 11 39C6 33 10 26 14 22" stroke="none" />
    <path fill="none" d="M14 24Q5 33 12 40Q16 44 20 44M19 17Q22 13.7 28 14M31 14Q36 13 41 16M51 27Q56 33 51 38" />
    <g className="pup-near-ear">
      <path d="M43 17C48 14 49 10 52 8C57 4 57 11 59 13C66 23 57 25 50 28" />
      <path d="M51 25Q61 23 59.5 18Q59 22 51 25" fill="#f8e5ea" stroke="none" />
    </g>
    {pose === 'boop' ? <g className="pup-profile">
      <path d="M15 23Q13 28 8 28Q3 32 10 38Q15 42 21 41" />
      <path d="M6 29Q3 27 6 26Q13 25 10 30Q9 32 6 29Z" fill={ink} stroke="none" />
      <path d="M17 27q3-5 7-1M10 35q4 2 7-1" strokeWidth="1.9" fill="none" />
      <ellipse cx="24" cy="31.5" rx="4" ry="2" fill={cheek} stroke="none" />
    </g> : <g transform={look}>
      <path d={look ? 'M13.9 29.7l-1 1.6M37 30l-1 1.5m3.5-1.3-1.1 1.6' :
        'M12.7 29l-1 1.6m3.3-1.3-1 1.5M37 30l-1 1.5m3.5-1.3-1.1 1.6'}
        fill="none" stroke={cheek} strokeWidth="1.25" />
      {pose === 'stroke' && <g className="pup-expectant" stroke="none" fill={ink}>
        <circle cx="16.6" cy="26" r="1.55" /><circle cx="31.8" cy="26.7" r="1.55" />
      </g>}
      {sleepy || happy || squint ? <path className="pup-lids" fill="none" strokeWidth="1.9" d={
        sleepy ? 'M15 28q2 2.5 4 0M30 29q2 2.5 4 0'
          : happy ? 'M15 28q2-3.7 4 0M30 29q2-3.7 4 0'
          : 'M15.7 26.4l3.3 1.8-3.4 1.1M33.7 27.5l-3.3 1.3 3.3 1.7'
      } /> : <g className="pup-eyes" stroke="none" fill={ink}>
        <circle cx="17.4" cy="27.2" r="1.36" /><circle cx="32.5" cy="28.3" r="1.36" />
      </g>}
      <g transform={smelling ? 'translate(-1 1.5)' : reaching ? 'translate(-.9 1.5)' : undefined}>
        <path className="pup-muzzle" d="M21.5 27.6C21.8 26.7 25 26.8 25.3 27.7Q25.3 29 23.4 29.6Q21.3 29 21.5 27.6" fill={ink} stroke="none" />
        <path d="M23.3 29L23 32" fill="none" strokeWidth="1.65" />
        {!busy && pose !== 'lick' && <g className="pup-pant">
          <path d="M19.5 32.2Q24.6 47.8 29.8 33" fill="#e58388" />
        </g>}
        {pose === 'lick' && <path className="pup-lick" d="M25 32.5C22 35 15 36 11 32C8 29 6 33 9 36C14 41 24 39 29 33.5"
          fill="#ff8996" strokeWidth="1.6" />}
        {(pose === 'bite' || pose === 'eat') && <g className="pup-jaw">
          <path d="M17.8 32.8Q22 43 29.5 33.6" fill="#922f44" strokeWidth="1.8" />
          <path d="M19 33L21 35.4L22 32.5M26 33L27 35.5L28.5 33" stroke="none" />
        </g>}
        <path fill="none" d={busy && pose !== 'bite' ? 'M19 31.3Q20 33.5 23 32Q26 33.9 28 32.4'
          : 'M17.3 31.2Q19 33.7 23 32Q29 34.9 31.3 32.5'} />
        {pose === 'fetch' && <g transform="translate(20.4 38.7)" strokeWidth="1.55">
          <circle r="7" fill="#ff7266" />
          <path d="M-5.8-2Q0 3 5.3-3" stroke="#fff6dd" fill="none" strokeWidth="1.65" />
          <ellipse cx="-1" cy="-4" rx="1.9" ry=".85" fill="#ffb894" stroke="none" />
        </g>}
      </g>
    </g>}
    {sleepy && <g className="pup-dream">
      <path d="M21 29Q14 26 13 33Q13 38 18 37Q23 36 21 29" fill="#a0e8ff" fillOpacity=".65" stroke="#6783a0" strokeWidth="1.1" />
      <path d="M15 33Q15 31 17 31" stroke="white" strokeWidth="1.4" />
    </g>}
  </g>
}

function Collar() {
  return <g strokeWidth="1.5">
    <path d="M18 42C25 46 45 43 51 36Q54 37 53 40C45 47 25 50 18 45Z" fill="#f56759" />
    <g className="pup-medal">
      <circle cx="29" cy="48.3" r="3.4" fill="#ffc955" />
      <path d="M27.5 48.3Q27.6 47 29 46.9" stroke="#fffade" strokeWidth="1.3" fill="none" />
    </g>
  </g>
}

function Pads() {
  return <g transform="translate(0 12)">
    <ellipse rx="5" ry="5.5" />
    <path d="M-2.1 2Q0-2.6 2.1 2Q2.8 4 0 3.4Q-2.9 4-2.1 2" fill={cheek} stroke="none" />
    <path d="M-2.4-.7v-.1M0-2v-.1M2.4-.7v-.1" stroke={cheek} strokeWidth="1.8" />
  </g>
}

// Coordinates are anchored at the shoulder/hip. A paw is drawn over its own
// joint so the stride never opens a gap between foot and body.
function Paw({ at, limb, angle, pads }: { at: string; limb: string; angle: number; pads?: boolean }) {
  return <g transform={`translate(${at}) rotate(${angle})`}>
    <g className={`pup-leg pup-${limb}`}>
      <path d="M-3.5 0Q-3.7 6-5 11C-6.4 17 .8 19 2.5 13Q4.7 6 3.7 0" />
      {pads && <Pads />}
    </g>
  </g>
}

export const PuppySprite = React.memo(function PuppySprite({ pose, still }: { pose: PuppyPose; still: boolean }) {
  const fast = pose === 'run' || pose === 'jump' || pose === 'fetch'
  const sleep = pose === 'sleep'
  const tucked = pose === 'caught' || pose === 'cry'
  const low = pose === 'lie' || sleep || tucked || pose === 'stroke'
  const down = pose === 'eat' || pose === 'sniff' || pose === 'bow'
  const sit = pose === 'sit' || pose === 'pat' || pose === 'lick' || pose === 'five' || pose === 'boop'
  const mark = pose === 'mark'
  const roll = pose === 'roll'
  const head = tucked ? 'translate(-1 12)' : low ? 'translate(-2 16)' : down ? 'translate(-5 14) rotate(-17 27 38)'
    : sit ? 'translate(3 1)' : pose === 'bite' ? 'translate(-7 4) rotate(-5 29 28)'
    : fast ? 'translate(-1 -1)' : undefined

  return <svg className="pup-art" viewBox="0 0 82 68" fill={snow} stroke={ink}
    style={pose in contactMs ? { '--contact': contactMs[pose as PuppyContact] + 'ms' } as React.CSSProperties : undefined}
    strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"
    data-pose={pose} data-still={still || undefined} data-fast={fast || undefined}
    data-low={low || undefined} data-down={down || undefined}
    aria-hidden="true" focusable="false">
    <ellipse className="pup-shadow" cx="41" cy="65" rx={low ? 33 : 23} ry="3" fill="#200e31" opacity=".26" stroke="none" />
    <g className="pup-body">
      <g fill={shade}>
        <Paw at={low || down ? '35 60' : sit ? '33 49' : '34 48'} limb="far-front" angle={low || down ? 83 : fast ? 19 : -5} pads={roll} />
        {!sit && !low && <Paw at="61 48" limb="far-back" angle={fast ? -26 : 7} pads={roll} />}
      </g>
      <g transform={low ? 'translate(63 52)' : sit ? 'translate(59 51)' : 'translate(65 40)'}>
        <path className="pup-tail" d={tucked ? 'M-2 -4Q11 0 13 7Q13 13 4 10L-2 6' : 'M-2 0Q6-3 6-9C6-15 14-14 13-7Q12 0 2 5'} />
      </g>
      <g className="pup-belly">
        <path d={low ? 'M13 56C16 43 37 42 50 42C71 42 76 63 60 64C40 66 20 66 13 56Z'
          : down ? 'M14 54C16 35 50 24 64 34C80 51 60 59 31 64Q18 65 14 54Z'
          : sit ? 'M24 37C27 25 52 28 59 41C75 63 58 65 45 64Q21 64 24 37Z'
          : 'M15 36C20 25 51 24 64 35C78 47 61 57 44 59C24 61 13 53 15 36Z'} />
      </g>
      {low || sit ? <path d={low ? 'M53 58C63 61 62 66 56 66Q48 66 46 65'
        : 'M60 46Q68 64 55 66H42C36 66 37 61 43 60L49 59Q45 51 51 48'} />
        : <Paw at={mark ? '56 47' : '57 48'} limb="back" angle={mark ? -118 : fast ? -88 : -10} pads={mark || roll} />}
      {pose !== 'pat' && pose !== 'five' && <Paw at={low ? '22 60' : down ? '19 59' : sit ? '31 50' : '24 50'} limb="front"
        angle={low || down ? 78 : fast ? 69 : 3} pads={roll} />}
      <g transform={head}>
        <g className="pup-neck">
          <Collar />
          <PuppyFace pose={pose} />
        </g>
      </g>
      {pose === 'pat' && <Paw at="29 56" limb="front" angle={127} pads />}
      {pose === 'five' && <g transform="translate(32 50)">
        <g className="pup-high-five">
          <path d="M-4 0Q-6 9-4 24H4Q3 12 4 0" />
          <g transform="translate(0 13)"><Pads /></g>
        </g>
      </g>}
    </g>
  </svg>
})
