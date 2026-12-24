import React, { useId, type CSSProperties } from 'react'
import type { GenerationResultType } from '../../model/generationCanvasTypes'

/** The same little messenger folds its wings when the celebration settles. */
export const WingedStar = React.memo(function WingedStar() {
  const gold = useId()
  const feather = 'M34 25Q23 14 5 13C1 13 3 21 9 24C4 25 9 32 15 32C12 38 23 41 32 34Z'
  return <svg className="completion-star" viewBox="0 0 94 67" fill="none">
    <defs>
      <linearGradient id={gold} x1=".3" y1="0" x2=".7" y2="1">
        <stop stopColor="#fffde5" /><stop offset=".35" stopColor="#ffe885" />
        <stop offset=".78" stopColor="#ffb74d" /><stop offset="1" stopColor="#ff8692" />
      </linearGradient>
    </defs>
    {[false, true].map(right => <g key={String(right)} transform={right ? 'translate(94 0) scale(-1 1)' : undefined}>
      <g className="completion-feather">
        <path d={feather} fill="#fff" stroke="#adadf3" strokeWidth="1.8" />
        <path d="M9 23q9 5 14 4M14 32q7 1 10-1" stroke="#c6caf9" strokeWidth="2" strokeLinecap="round" />
      </g>
    </g>)}
    <path d="M41 9Q47-1 53 9L59 20L71 22Q82 24 74 33L65 42L67 54Q68 64 58 60L47 54L36 60Q26 64 27 54L29 42L20 33Q12 24 23 22L35 20Z"
      fill={'url(#' + gold + ')'} stroke="white" strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M39 21l5-9" stroke="white" strokeWidth="3.5" strokeLinecap="round" />
    <path d="M35 34q3-6 6 0m12 0q3-6 6 0M44 38q3 5 6 0" stroke="#773e50" strokeWidth="2.8" strokeLinecap="round" />
    <path d="M34 39h3m20 0h3" stroke="#ff9186" strokeWidth="4.2" strokeLinecap="round" />
    <circle cx="69" cy="51" r="13" fill="#1fad8b" stroke="white" strokeWidth="3" />
    <path d="m63.5 51 4 4 7-8" stroke="white" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
})

function CloudBank({ upper }: { upper?: boolean }) {
  const mist = useId()
  return <svg className={'completion-cloud ' + (upper ? 'is-upper' : 'is-lower')} viewBox="0 0 180 96" fill="none">
    <defs>
      <linearGradient id={mist} x1=".4" y1=".15" x2=".54" y2="1">
        <stop stopColor="white" /><stop offset=".35" stopColor="var(--ice)" />
        <stop offset=".68" stopColor="var(--aura)" stopOpacity=".83" />
        <stop offset="1" stopColor="var(--haze)" stopOpacity=".05" />
      </linearGradient>
    </defs>
    <path d="M4 68C19 74 37 63 35 50C33 39 44 28 55 33C59 3 100 4 104 35C128 28 134 50 133 57C149 52 148 70 176 64C157 83 111 89 66 82C44 78 26 83 4 68Z"
      fill={'url(#' + mist + ')'} opacity=".9" />
    <g stroke="white" strokeLinecap="round">
      <path d="M6 68C28 74 39 60 36 47C33 33 51 26 58 39C65 53 43 54 46 44M56 33C60 6 94 6 102 28" strokeWidth="1.5" />
      <path d="M78 63C100 63 92 36 112 34C131 32 132 58 116 56C105 54 112 43 117 49M119 66C146 47 149 75 174 65" strokeWidth="1.3" />
      <path d="M12 79C34 90 68 70 62 59C57 48 43 63 58 64C76 66 91 94 151 78" opacity=".8" />
      <path d="M30 75C53 82 66 64 76 58C86 52 82 41 76 45C71 48 76 52 78 49" opacity=".8" />
    </g>
  </svg>
}

const flash = 'M-3 154 1 137 -8 120 -4 121 -12 101 -5 91 -9 87 -1 70 -4 64 0 51 1 30 M-12 101 -20 88 -19 84 -31 73 M225 0 243 -4 250 1 265 -9 269 -6 293 -13 303 -7 307 -9 324 1 321 7 328 15 325 31 333 39 326 45 331 59 320 83 M325 31 341 21 341 15 352 6 M83 213 101 208 114 215 118 213 130 222 148 217 153 220 174 211 186 216 208 209 M130 222 148 227 149 232 159 236'
const star = 'M12 0C14 9 15 10 24 12C15 14 14 15 12 24C10 15 9 14 0 12C9 10 10 9 12 0'
const note = 'M9 4 22 1V16A4.7 3.8-24 1 1 19.5 13V7L11 9V19A4.7 3.8-24 1 1 8.5 16Z'
const heart = 'M12 22Q-4 11 2 5Q7 0 12 7Q17 0 22 5Q28 11 12 22'
const sparks = [
  // origin as a percentage of the frame, drift in screen pixels, size, delay
  [9, 1, -15, -44, 20, .1], [32, 0, -14, -61, 8, .65], [63, 0, 8, -36, 15, .24],
  [85, 0, -2, -66, 22, .56], [100, 12, 57, -39, 12, .1], [100, 40, 38, -27, 21, .84],
  [100, 78, 45, 15, 10, .38], [97, 99, 26, 36, 24, .35], [76, 100, 10, 27, 11, .9],
  [45, 100, -14, 50, 16, .15], [22, 100, -31, 48, 11, .7], [0, 95, -53, 32, 22, .34],
  [0, 72, -50, -21, 9, .98], [0, 39, -34, -19, 18, .04], [0, 12, -49, -35, 8, .8],
]

export const CompletionBurst = React.memo(function CompletionBurst({ media }: { media: GenerationResultType }) {
  return <div className="completion-burst">
    <div className="completion-rim" />
    <svg className="completion-arc" viewBox="0 0 320 210" preserveAspectRatio="none" fill="none" strokeLinejoin="round">
      <path d={flash} pathLength="1" stroke="var(--ice)" strokeWidth="3.5" opacity=".45" vectorEffect="non-scaling-stroke" />
      <path d={flash} pathLength="1" stroke="white" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
    </svg>
    <CloudBank /><CloudBank upper />
    {media === 'audio' && <div className="completion-equalizer">
      {[5, 12, 8, 18, 10, 24, 14, 7, 22, 12, 17, 8, 5].map((height, i) => (
        <i key={i} style={{ height, animationDelay: -.16 * (i % 5) + 's' }} />
      ))}
    </div>}
    {media === 'video' && <div className="completion-film" />}
    {sparks.map(([x, y, dx, dy, width, delay], i) => <svg key={i} className="completion-spark"
      style={{ left: x + '%', top: y + '%', width, '--dx': dx + 'px', '--dy': dy + 'px',
        animationDelay: delay + 's' } as CSSProperties} viewBox="0 0 24 24">
      <path d={i % 4 === 3 ? media === 'audio' ? note : heart : star}
        fill={['#ffe699', 'var(--ice)', '#fff', 'var(--blush)'][i % 4]} stroke="white" strokeWidth="1" />
    </svg>)}
  </div>
})
