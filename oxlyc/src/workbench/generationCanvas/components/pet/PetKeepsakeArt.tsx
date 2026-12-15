import React from 'react'
import { PetJourneyArt, type JourneyKind } from './PetJourneyArt'

export type KeepsakeKind = 'garden' | 'bunny' | 'sky' | 'studio' | 'dream' | 'berry' | JourneyKind
type Version = { variant: 0 | 1 }

const star = 'M0 -11Q2 -11 4 -4L11 -3Q13 -2 7 3L8 10Q8 12 0 7Q-10 13 -9 9L-7 3Q-16 -4 -10 -4L-4 -5Z'
const heart = 'M0 8Q-14 -1 -7 -6Q-4 -9 0 -4Q5 -10 8 -5Q11 -1 0 8Z'
const sparkle = 'M0 -7Q1 -1 5 0Q1 1 0 7Q-1 1 -5 0Q-1 -1 0 -7'
const daisy = 'M-1 -3C-4 -11 6 -9 4 -3C12 -4 10 5 4 4C7 10 -2 11 -2 5C-9 11 -13 2 -6 1C-13 -4 -5 -9 -1 -3Z'

function Face({ sleepy = false }: { sleepy?: boolean }) {
  return <g fill="none" stroke="#694252">
    <path d="M-11 3l3 -1M8 3l3 -1" stroke="#fb96a0" strokeWidth="4" />
    <path d={sleepy ? 'M-8 -2q2 3 4 0M4 -2q2 3 4 0' : 'M-6 -2v1M6 -2v1'} strokeWidth={sleepy ? 1.7 : 2.6} />
    <path d="M-2 1q2 3 4 0" strokeWidth="1.6" />
  </g>
}

function Rabbit({ asleep = false }: { asleep?: boolean }) {
  return <g fill="#fffdf3" stroke="#a57077">
    <path d="M-12 -10C-31 -35 -10 -43 -5 -14L3 -14C8 -44 31 -37 12 -10C30 15 -27 18 -12 -10Z" />
    <path d="M-15 -25l4 10M14 -26l-5 10" stroke="#feb8ba" strokeWidth="4" />
    <Face sleepy={asleep} />
  </g>
}

function Meadow() {
  return <>
    <path d="M6 84Q31 57 88 75Q149 58 193 77L182 82L188 86Q113 98 13 89L26 85" fill="#c6e7b3" />
    <path d="M21 82l-2 -5m4 5l2 -7m23 14l-3 -5m6 5l2 -4m90 -10l-1 -6m5 7l2 -6m14 17l2 -5" stroke="#73b090" />
    <path d="M29 84L68 78L55 85L97 80M120 90L145 84L177 79" stroke="#87bf83" strokeWidth="3" opacity=".4" />
    <path d={daisy} transform="translate(35 72) rotate(-17) scale(.82)" fill="white" />
    <path d={daisy} transform="translate(151 82) scale(.72)" fill="#ff9eaa" />
    <path d={daisy} transform="translate(174 73) scale(.55)" fill="#fff9ee" />
    <path d="M34 72h1M151 82h1M174 73h.5" stroke="#faad51" strokeWidth="5" />
  </>
}

function Flower({ variant }: Version) {
  return <>
    <g stroke="#679974" fill="#aade8f">
      <path d="M100 84Q105 70 100 50" strokeWidth="4" />
      <path d="M100 80Q76 83 69 65Q91 63 100 80ZM103 74Q108 58 131 58Q126 78 103 74Z" />
      <path d="M84 72l16 8M103 74l16 -8" />
    </g>
    <g transform="translate(100 40) rotate(-8)">
      <path fill="#ffa9b3" stroke="#cd657c"
        d="M-10 -20C-7 -34 12 -33 13 -19C29 -27 36 -7 24 0C39 10 24 28 13 19C9 33 -9 33 -12 21C-27 30 -37 12 -24 2C-39 -8 -26 -26 -10 -20Z" />
      <path d="M-21 -12l1 3M-1 -23l-1 3M20 9l1 3M-21 12l1 3M1 20l1 3" stroke="#ffdad9" strokeWidth="4" />
      <ellipse rx="16" ry="14" fill="#ffe391" stroke="#c77a58" />
      <Face />
      {variant === 0
        ? <path d={star} transform="translate(24 -15) rotate(15)" fill="#ffdb65" stroke="#cd8551" />
        : <g stroke="#8e659e" fill="#cfaaef" transform="translate(24 -15) rotate(36)">
          <path d="M0 -3Q-17 -16 -13 7Q-12 11 0 3Q16 12 13 3Q16 -15 0 -3Z" />
          <circle r="4" fill="#f7d5fd" />
        </g>}
    </g>
  </>
}

export function GardenFlower({ variant }: Version) {
  return <svg data-pet-bloom={variant} viewBox="62 0 80 88" width="34" height="37" aria-hidden="true"
    strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" fill="none">
    <Flower variant={variant} />
  </svg>
}

function Garden({ variant }: Version) {
  return <>
    <Meadow />
    <Flower variant={variant} />
    <g transform="translate(50 41) rotate(-30)">
      <path d="M0 0C-19 -15 -13 6 -7 1Q-9 11 0 3Q8 11 7 1C15 5 18 -15 0 0" fill="#ab95e7" />
      <path d="M0 -2v7" stroke="#8762a2" />
    </g>
    <path d="M9 55Q33 44 28 57T44 48" strokeDasharray="2 5" stroke="#aa84bd" strokeWidth="1.6" />
  </>
}

function Bunny({ variant }: Version) {
  return variant === 0 ? <>
    <path d="M16 76Q101 67 179 77L144 80L175 83Q95 92 28 84L50 79Z" fill="#f3c6a4" />
    <g transform="translate(102 44) rotate(-6)">
      <Rabbit />
      <path d="M-15 -15C-18 -29 10 -33 15 -15Q2 -9 -15 -15Z" fill="#7a78c0" stroke="#715184" />
      <path d="M-15 -15Q-35 -6 -7 -10L13 -14Z" fill="#514d8c" stroke="#715184" />
      <path d={star} transform="translate(-3 -20) scale(.45)" fill="#ffda74" />
    </g>
    <g transform="translate(102 73) rotate(5)">
      <path d="M-24 -9H24V9Q24 13 19 13H-22Z" fill="#638b99" stroke="#446175" />
      <path d="M-24 -9l-1 -7l48 -6l1 7Z" fill="#4e6177" stroke="#4e6177" />
      <path d="M-21 -12l3 -4m9 3l3 -4m9 2l3 -4m9 3l3 -4M-15 0h30M-14 6H4m4 0h6" stroke="#fff9ec" strokeWidth="3" />
      <path d="M-24 0c9 -5 9 11 0 9q-7 -5 0 -9ZM24 -1c-11 -3 -9 11 0 8q8 -4 0 -8Z" fill="#fffdf3" stroke="#ae7b7f" />
    </g>
    <path d="M139 42l12 -10M143 49l16 -1M141 55l9 6" stroke="#ea8f73" strokeWidth="3" />
    <path d={heart} transform="translate(48 39) rotate(-22)" fill="#f994a4" />
  </> : <>
    <path d="M11 68C62 93 65 29 41 43S53 85 87 65" stroke="#ae87b6" strokeDasharray="3 5" />
    <g transform="translate(102 47) rotate(-13)">
      <g transform="translate(-4 -8) scale(.96 .9)"><Rabbit /></g>
      <path d="M-37 -4L-3 33L78 -2Z" fill="#bca8ed" stroke="#8878b9" />
      <path d="M-25 31L78 -2L-8 9Z" fill="#fffaf9" stroke="#8878b9" />
      <path d="M-5 32L5 19L78 -2L-8 9Z" fill="#e7dcfe" stroke="#8878b9" />
      <path d="M-11 2c-6 -4 -9 8 -1 8q6 0 1 -8M10 1c8 -4 7 8 0 8q-6 -2 0 -8" fill="#fffaf9" stroke="#ae7b7f" />
    </g>
    <path d="M63 36l12 -4m-17 7l-7 2m85 24l15 -6m-19 13l9 -4" stroke="#86acda" />
  </>
}

function Sky({ variant }: Version) {
  return <>
    <g transform="rotate(-12 95 56)" strokeWidth="6">
      <path d="M27 63C31 1 112 -1 122 64" stroke="#ffa9ad" />
      <path d="M32 66C40 5 109 14 117 65" stroke="#ffe282" />
      <path d="M38 66C48 16 102 21 111 66" stroke="#96d9b8" />
    </g>
    <path d="M9 77q-3 -11 11 -10q8 -25 25 -8q18 -2 16 16ZM146 31q0 -8 10 -8q9 -17 19 -1q14 -3 11 8Z" fill="#fffdf7" />
    <g transform="translate(103 59)" stroke="#8e90bf" fill="#fffdf5">
      {variant === 0 ? <>
        <path d="M24 0Q48 6 54 -8Q41 -10 45 -23Q55 -25 58 -16Q61 -28 73 -26Q75 -10 61 -8Q60 16 27 21L-18 20"
          fill="#8fcbeb" />
        <path d="M-12 -21Q-22 -33 -13 -37Q-7 -36 -12 -21ZM-8 -23Q-8 -41 2 -38Q8 -34 -8 -23Z" fill="#8fcbeb" stroke="none" />
      </> : <>
        <path d="M-19 -11Q-32 -17 -29 -28C-37 -52 -9 -54 -9 -36Q-3 -28 -7 -17M7 -13Q3 -30 12 -35C17 -54 44 -48 31 -25Q31 -15 19 -11" />
        <path d="M-21 -36l6 14M23 -34l-8 13" stroke="#ffb7be" strokeWidth="7" />
      </>}
      <path d="M-35 22C-59 19 -50 -2 -38 0Q-36 -14 -23 -13C-20 -29 11 -30 16 -13Q32 -20 34 -4C54 3 40 24 28 23Z" />
      <g transform={variant ? 'translate(0 2) scale(1.5)' : 'translate(-16 3) scale(1.5)'}><Face /></g>
      {variant === 0 && <path d="M12 9Q22 23 33 11" fill="#a2d1ee" />}
    </g>
    <path d="M26 84l-7 1m18 1l6 -2m77 5l21 -4m2 -6l10 -3" stroke="#fffdfb" strokeWidth="3" />
  </>
}

function Studio({ variant }: Version) {
  return <>
    <Meadow />
    <path d="M127 38l-1 -12h-10l2 12" fill="#ceb0c5" stroke="#a46d74" />
    <path d={heart} transform="translate(128 15) rotate(18) scale(.75)" fill="#f9889b" />
    <path d="M67 48L103 17L133 44L135 83L68 85Z" fill="#fff4d7" stroke="#b07868" />
    <path d="M61 53Q52 52 57 46L99 13Q102 10 107 14L146 47Q149 55 138 52L102 24Z"
      fill="#fc948c" stroke="#b76666" />
    <path d="M70 41l23 -18m20 1l13 11" stroke="#ffc1a7" strokeWidth="3" />
    <path d="M86 82V66C85 55 72 54 73 65V84" fill="#b2d6cc" stroke="#779a94" />
    <circle cx="82" cy="71" r="1.8" fill="#976457" />
    <path d="M97 40q5 -8 10 0v4h-10Z" fill={variant ? '#a1c8ee' : '#ffcc67'} />
    {!variant && <ellipse cx="111" cy="64" rx="22" ry="17" fill="#ffdf70" opacity=".48" />}
    <path d="M98 53L124 52L125 72L98 73Z" fill={variant ? '#b3dfe5' : '#ffcb55'} stroke="#ab7770" />
    <path d="M111 53V72M99 62h26" stroke="#fff9eb" strokeWidth="2.8" />
    {variant ? <>
      <path d="M91 60Q96 44 116 49T131 69Q129 77 110 74" stroke="#76ac72" strokeWidth="4" />
      <path d="M88 60l-2 -8l8 4m35 6l8 -3l-6 8m-11 8l-7 7l-2 -6" fill="#7aaf74" />
      {[[97, 51], [114, 48], [129, 57], [127, 72]].map(([x, y]) =>
        <path key={x} transform={`translate(${x} ${y}) scale(.63)`} d={daisy} fill="#f495b6" />)}
    </> : <>
      <path d="M92 45l-7 -5m4 15l-6 1m53 -1l7 -3m-9 10l10 2" stroke="#f2b247" />
      <path d={star} transform="translate(48 28) rotate(-12) scale(.85)" fill="#ffdb65" stroke="#dc9b52" />
    </>}
  </>
}

function Dream({ variant }: Version) {
  return <>
    <path d="M12 82Q8 70 23 70Q32 51 49 67Q64 64 71 80ZM135 80Q138 66 151 68Q160 49 175 64Q188 60 194 79"
      fill="#fff2f4" opacity=".8" />
    {variant === 0 ? <>
      <path d="M64 14l4 68m65 -69l-3 68" stroke="#fff5c3" />
      <path d="M60 81l79 -1l-5 6l-69 1Z" fill="#e6b1a7" stroke="#916988" />
      <g transform="translate(106 58) rotate(21)"><Rabbit asleep /></g>
      <path d="M89 15C42 31 81 113 127 66C93 76 74 39 89 15Z" fill="#ffdf78" stroke="#c58b58" />
      <path d="M74 41q3 -11 6 -13M85 68l6 4" stroke="#fffbce" strokeWidth="3" />
    </> : <>
      <path d="M114 59L114 14L144 47L116 52" fill="#fff1ec" stroke="#a16a90" />
      <path d="M119 36l9 -2m-10 8l17 -2" stroke="#f7b1ba" strokeWidth="4" />
      <path d={star} transform="translate(88 46) rotate(-14) scale(2.2)" fill="#ffe178" stroke="#c58b58" strokeWidth="1" />
      <g transform="translate(87 48) rotate(-10)"><Face /></g>
      <path d="M50 54Q92 65 151 47Q138 78 106 78Q67 86 50 54Z" fill="#ffbaba" stroke="#a26480" />
      <path d="M63 64q29 7 75 -6" stroke="#fff4e6" strokeWidth="4" />
      <path d="M44 81q16 5 32 -1t28 3t46 -6M88 90l36 -2" stroke="#cae3ff" strokeWidth="3" />
    </>}
    <path d={star} transform="translate(40 32) rotate(-12) scale(.67)" fill="#ffeb96" />
    <path d={star} transform="translate(159 45) rotate(12) scale(.45)" fill="#ffe7a4" />
    <path d="M154 27l14 -8M52 52l-18 7M109 16l-4 3" stroke="#fdf3fb" strokeWidth="2.7" />
  </>
}

function Strawberry() {
  return <g fill="#f87980" stroke="#c95b63">
    <path d="M-9 -3C-9 -15 10 -13 9 -3Q8 5 1 10Q-6 10 -9 -3Z" />
    <path d="M0 -8l-9 3l3 -5l-3 -3l7 1l1 -5l4 5l7 -1l-4 4l3 4Z" fill="#83b679" stroke="none" />
    <path d="M-5 -2v1M1 -3v1M5 0v1M-1 4v1" stroke="#ffe89b" />
  </g>
}

function Berry({ variant }: Version) {
  return <>
    <g stroke="#fd9896" strokeWidth="7" opacity=".25">
      <path d="M21 75h157M15 86h158" />
      <path d="M29 73v14m12 -16v18m12 -16v18m12 -20v18m12 -18v20m12 -20v19m12 -18v19m12 -20v18m12 -19v20m12 -20v18m12 -17v18m12 -18v18m12 -19v15" />
    </g>
    {variant === 0 ? <>
      <ellipse cx="100" cy="75" rx="57" ry="12" fill="#e0e7ff" stroke="#9889bf" />
      <path d="M63 43L137 40V73Q101 83 65 73Z" fill="#ffd993" stroke="#bf8067" />
      <path d="M66 63Q104 69 136 62" stroke="#ff98a0" strokeWidth="6" />
      <path d="M65 65Q104 71 136 64" stroke="#fff1de" strokeWidth="3" />
      <path d="M62 43C61 28 132 23 138 40Q142 61 127 47C120 55 114 46 110 47Q93 50 81 46Q74 64 70 48Q60 55 62 43Z"
        fill="#fffdf2" stroke="#bb8178" />
      <g transform="translate(82 32) rotate(-16)"><Strawberry /></g>
      <g transform="translate(116 30) rotate(14)"><Strawberry /></g>
      <g transform="translate(99 27) rotate(-5) scale(1.24)"><Strawberry /></g>
      <g transform="translate(100 55)"><Face /></g>
    </> : <>
      {[-1, 1].map(sign => <g key={sign} transform={`translate(${100 + sign * 26} 56) rotate(${-sign * 9})`}>
        <path d="M-20 -16H20L15 21Q1 26 -15 21Z" fill="#fff7ec" stroke="#ba8294" />
        <path d="M-17 -10Q0 -7 17 -11L13 19Q1 23 -13 19Z" fill={sign === 1 ? '#ffb7c5' : '#ffcad1'} />
        <path d="M-20 -16C-20 -23 21 -22 20 -16S-19 -10 -20 -16Z" fill="#ffd2cc" stroke="#ba8294" />
        <g transform={`scale(${sign} 1)`}>
          <path d="M6 -16v-17l16 -5" stroke="#79acbf" strokeWidth="5" />
          <path d="M6 -16v-17l16 -5" stroke="#fffce5" strokeWidth="5" strokeDasharray="3 5" />
          <g transform="translate(15 -17) rotate(25) scale(.8)"><Strawberry /></g>
        </g>
        <Face sleepy={sign === -1} />
      </g>)}
      <path d={heart} transform="translate(100 23) rotate(-9)" fill="#f27386" />
    </>}
  </>
}

const scenes = { garden: Garden, bunny: Bunny, sky: Sky, studio: Studio, dream: Dream, berry: Berry }
const washes = { garden: '#d9f0f3', bunny: '#ffead6', sky: '#bbdef7', studio: '#d7e9fa', dream: '#a6a5db', berry: '#ffe4dc' }

export function PetKeepsakeArt({ kind, variant }: { kind: KeepsakeKind } & Version) {
  if (kind === 'lantern' || kind === 'seaside' || kind === 'picnic') return <PetJourneyArt kind={kind} variant={variant} />
  const Scene = scenes[kind]
  return <svg viewBox="0 0 200 100" width="100%" style={{ display: 'block', height: 'auto' }}
    aria-hidden="true" focusable="false" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" fill="none">
    <path fill={washes[kind]} d="M8 29L24 22L13 20L62 12L41 12Q117 2 183 14L175 19L193 20L186 30L198 36L188 45L195 54L184 61L195 73L165 82L184 83Q116 99 26 88L36 83L7 85L13 74L3 70L10 59L4 46L15 39Z" />
    <path d="M25 29l40 -11l-12 7l45 -14M124 16l-6 6l31 -4m6 3l24 -3M10 65l28 -9l-23 11M142 65l39 -9l-21 9l28 -1"
      stroke="#fffdf5" strokeWidth="3.5" opacity=".27" />
    <Scene variant={variant} />
    <g fill={kind === 'dream' ? '#fff4ca' : '#f9b34c'}>
      <path d={sparkle} transform="translate(27 33)" />
      <path d={sparkle} transform={kind === 'bunny' && variant === 1 ? 'translate(161 53)' : 'translate(165 31) scale(1.25)'} />
      <path d={sparkle} transform="translate(145 20) scale(.65)" />
      <circle cx="175" cy="45" r="2" /><circle cx="40" cy="20" r="1.7" />
    </g>
    <path d="M18 39l4 -1m131 -5l2 -1M45 75l5 -2m6 9l3 -1M104 87l7 -2M155 70l5 -1m18 -35l4 -1"
      stroke="white" strokeWidth="2.5" opacity=".78" />
  </svg>
}
