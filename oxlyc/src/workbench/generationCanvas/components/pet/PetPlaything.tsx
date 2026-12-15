import React from 'react'
import type { Plaything } from './petPlaythings'
import './petPlaything.css'

export type { Plaything } from './petPlaythings'

const enamel = {
  ball: ['#fff8a6', '#ffd952', '#eb754b'],
  duck: ['#fff9bd', '#ffdc54', '#ff962c'],
  bunny: ['#fffcf1', '#fff0e8', '#e2adbc'],
  train: ['#adfff2', '#39d3c7', '#2d879f'],
  plane: ['#ffffff', '#dcf8ff', '#7dc8ff'],
  top: ['#fbc6ff', '#aa8fee', '#6554c2'],
  block: ['#ffefbf', '#ffcc89', '#dd8151'],
  yarn: ['#ffd1d9', '#ff91ac', '#c34284'],
}
const star = 'M0 -16Q1 -16 5 -6L15 -5Q17 -4 9 3L10 13Q10 15 0 9L-10 14Q-12 14 -9 3L-16 -4Q-17 -6 -5 -6Z'

// Keep the cream keyline behind the dark contour so the tiny silhouettes
// read equally well on white cards and on the night sky.
function Rim({ d }: { d: string }) {
  return <>
    <path d={d} fill="none" stroke="#fffdf7" strokeWidth="6" />
    <path d={d} />
  </>
}

function Ball() {
  return <>
    <Rim d="M48 7A41 41 0 1 1 48 89A41 41 0 1 1 48 7Z" />
    <g stroke="#fff1d3" strokeWidth="2.4">
      <path d="M11 35Q27 22 45 46Q56 15 70 15A40 40 0 0 0 11 35Z" fill="#ff718a" />
      <path d="M45 46Q72 37 87 54A40 40 0 0 1 60 86Q71 68 45 46Z" fill="#4edecd" />
      <path d="M45 46Q24 60 20 76A40 40 0 0 0 60 86Q71 68 45 46Z" fill="#a68afa" />
    </g>
    <path d="M12 65A41 41 0 0 0 87 35Q83 68 58 74Q29 81 12 65Z" fill="#7d305e" opacity=".24" stroke="none" />
    <circle cx="45" cy="46" r="18" fill="#fff8df" stroke="#de7c5d" />
    <path d={star} transform="translate(45 46) rotate(12) scale(.87)" stroke="#e79042" />
    <path d="M18 31Q23 21 36 18M44 16H46" strokeWidth="5" stroke="#fff" fill="none" />
  </>
}

function Duck() {
  return <>
    <g transform="translate(21 33) rotate(-24)">
      <path d="M0 4V24" stroke="#fffdf3" strokeWidth="11" />
      <path d="M0 4V24" strokeWidth="6" stroke="#aa7e67" />
      <g className="pet-plaything__key" fill="none">
        <path d="M0 0C-19 19 -19 -19 0 0C19 -19 19 19 0 0" stroke="#fffdf3" strokeWidth="10" />
        <path d="M0 0C-19 19 -19 -19 0 0C19 -19 19 19 0 0" stroke="#795473" strokeWidth="6.8" />
        <path d="M0 0C-19 19 -19 -19 0 0C19 -19 19 19 0 0" stroke="#f8b564" strokeWidth="3.3" />
      </g>
    </g>
    <Rim d="M37 45C31 29 42 16 53 15Q48 6 61 12Q70 7 68 16Q83 20 82 37Q96 43 82 50C88 74 71 87 43 87Q9 86 6 57Q4 39 15 45Q25 51 37 45Z" />
    <path d="M75 37Q84 41 89 38Q97 52 76 51Q66 44 75 37Z" fill="#fa8151" stroke="#bc593b" />
    <path d="M74 45Q80 47 87 44" stroke="#ba5131" fill="none" />
    <circle cx="61" cy="36" r="5.5" fill="#452f47" />
    <circle cx="59" cy="34" r="2.1" fill="white" stroke="none" />
    <path d="M52 45H57" stroke="#ff9273" strokeWidth="6" />
    <path d="M36 46Q52 60 81 53L80 60Q55 68 32 52Z" fill="#61ddc9" stroke="#438d92" />
    <path d="M25 57Q18 72 41 72Q57 71 55 60Q51 52 39 58Q34 61 25 57Z" stroke="#e19039" />
    <path d="M44 31Q45 25 52 23M31 64H35" stroke="#fffbe0" strokeWidth="4" fill="none" />
  </>
}

function Bunny() {
  return <>
    <g className="pet-plaything__ear">
      <Rim d="M31 45C11 33 9 6 23 6Q34 4 39 34Z" />
      <path d="M23 16L30 34" stroke="#f79bb7" strokeWidth="7" />
    </g>
    <g className="pet-plaything__ear pet-plaything__ear--far">
      <Rim d="M55 35Q62 6 80 14C96 22 78 36 73 26Q66 32 68 42Z" />
      <path d="M63 33Q65 22 74 20" fill="none" stroke="#f79bb7" strokeWidth="6" />
    </g>
    <Rim d="M26 65Q5 55 22 37Q35 22 59 28Q81 31 81 49Q82 59 70 65C90 81 67 95 55 86H40C22 95 9 77 26 65Z" />
    <path d="M48 28Q43 41 48 53M48 72V85" stroke="#be8890" strokeDasharray="2 4" strokeWidth="1.6" fill="none" />
    <path d="M34 46V48M62 46V48" stroke="#3c2e4a" strokeWidth="6" />
    <path d="M25 53H30M66 53H71" stroke="#ff98ab" strokeWidth="5" />
    <path d="M45 51H51L48 54ZM41 55Q44 59 48 54Q52 59 55 55" fill="#794657" />
    <path d="M48 65Q28 53 34 71Q36 76 48 69Q63 78 63 67Q63 56 48 65Z" fill="#ae8cf6" stroke="#7c4f94" />
    <circle cx="48" cy="67" r="5" fill="#ffe498" stroke="#a4686b" />
    <path d="M26 72Q34 70 38 82M70 72Q62 70 58 82" fill="none" stroke="#da8e9e" />
    <path d="M27 79H30M66 79H69" stroke="#ef93ab" strokeWidth="5" />
  </>
}

function Train() {
  return <>
    <Rim d="M10 70Q3 70 5 60Q6 57 12 57V29C2 28 5 15 12 15H43C52 15 53 27 44 29V40H60L58 28Q50 26 55 18H78Q83 25 75 28L73 40Q85 40 85 59Q91 58 91 66Q91 71 84 70Q85 84 71 86Q58 86 57 70H46A16 16 0 0 1 14 70Z" />
    <path d="M44 40H75Q84 40 84 57H44Z" fill="#ff7f76" />
    <path d="M64 42V56M74 43V56" stroke="#ffe492" strokeWidth="4" />
    <path d="M12 15H44Q52 16 47 27H8Q4 17 12 15Z" fill="#fa6a77" />
    <path d="M55 18H78Q83 26 75 28H58Q50 26 55 18Z" fill="#ffe594" />
    <rect x="19" y="31" width="18" height="18" rx="5" fill="#514976" stroke="#fdf4cb" strokeWidth="3" />
    <path d="M15 20H33M24 37V41M50 46H55" fill="none" stroke="white" strokeWidth="3.1" />
    <rect x="5" y="58" width="86" height="10" rx="4" fill="#5c5795" />
    {[30, 70].map((x, index) => <g key={x} transform={`translate(${x} 71) scale(${index ? .84 : 1})`}>
      <g className="pet-plaything__wheel">
        <circle r="15" fill="#ffc556" />
        <path d="M-11 0H11M0 -11V11" stroke="#c9713f" strokeWidth="3.4" />
        <circle r="6" fill="#fff9ed" />
      </g>
    </g>)}
  </>
}

function Plane() {
  return <>
    <Rim d="M6 32L88 11Q92 10 90 16L68 84Q67 89 62 85L40 66L25 77Q21 78 21 73L24 50L5 36Q1 33 6 32Z" />
    <path d="M24 50L89 12L36 59L23 75Z" fill="#789ae7" stroke="#5364a6" />
    <path d="M36 59L41 66L23 75Z" fill="#465480" strokeWidth="1" />
    <path d="M36 59L89 12L66 86Z" fill="#a9e6ff" stroke="#656ea5" />
    <path d="M44 53L52 46L74 62L71 72Z" fill="#ff7093" stroke="none" />
    <path d="M17 34L31 45L41 40L28 30Z" fill="#ff84a7" stroke="none" />
    <path d="M42 56L76 25M49 25L66 20" stroke="white" strokeWidth="3" />
  </>
}

function Top() {
  return <g transform="rotate(12 48 48)">
    <Rim d="M40 27V19C30 12 43 6 48 6S65 13 56 19V27Q89 36 88 49C87 65 60 68 55 80L51 89Q48 93 45 89L41 80C35 68 8 65 8 49Q7 36 40 27Z" />
    <rect x="37" y="7" width="22" height="13" rx="6" fill="#ff88ad" />
    <path d="M11 45Q48 62 85 45Q80 31 48 24Q15 31 11 45Z" fill="#75f1d8" stroke="#498d92" />
    <path d="M9 43Q48 62 87 43L86 55Q48 74 10 55Z" fill="#ffce56" stroke="#b77c67" />
    <path className="pet-plaything__stripe" d="M15 51Q48 65 81 51" fill="none" stroke="#fff8dc" strokeDasharray="9 10" strokeWidth="4" />
    <path d="M39 77L57 77L50 89Q48 92 45 89Z" fill="#ff8298" />
    <path d="M24 40L35 35M46 12H50" fill="none" stroke="white" strokeWidth="4.5" />
  </g>
}

function Block() {
  return <>
    <Rim d="M9 28Q9 23 14 21L41 8Q46 5 51 7L82 17Q87 19 87 25V68Q87 73 82 75L54 89Q50 91 44 89L14 78Q9 76 9 70Z" />
    <path d="M10 26L48 39L86 22Q85 19 80 18L48 8Q45 7 42 9L14 22Q11 23 10 26Z" fill="#ffe4a3" />
    <path d="M48 39L86 22V69Q86 73 82 75L52 89H48Z" fill="#e78d59" />
    <path d="M15 34L42 44V82L15 72Z" fill="#f06c72" stroke="#b9664c" />
    <path d="M55 43L80 32V69L55 81Z" fill="#57c4bd" stroke="#a46043" />
    <path d="M20 67L28 46L37 73M24 61L33 64" fill="none" stroke="#fff7ca" strokeWidth="5.4" />
    <path d={star} transform="matrix(.69 -.31 0 .85 68 56)" fill="#fff1c0" stroke="none" />
    <path d="M32 21L49 16L65 21L47 28Z" fill="#aa80d7" stroke="#d69c72" />
    <path d="M16 29L47 40" stroke="#fff5da" strokeWidth="3" />
  </>
}

function Yarn() {
  return <>
    <path d="M43 80Q58 96 69 80C79 65 94 75 88 85" fill="none" stroke="#fffefd" strokeWidth="11" />
    <path d="M43 80Q58 96 69 80C79 65 94 75 88 85" fill="none" stroke="#af4670" strokeWidth="7" />
    <path d="M43 80Q58 96 69 80C79 65 94 75 88 85" fill="none" stroke="#ff99b5" strokeWidth="3.6" />
    <Rim d="M9 45Q7 29 21 20Q33 7 47 9Q67 7 77 23Q91 37 84 52Q83 69 66 76Q51 88 32 80Q11 74 9 45Z" />
    <g fill="none">
      <path d="M12 38Q27 21 53 17M12 46Q34 28 61 23M13 55Q34 37 68 31M17 63Q44 44 75 39M20 68Q54 50 81 46M37 79Q45 64 54 59M53 80Q61 65 79 63M43 10Q71 24 76 40M58 10Q79 24 84 39" stroke="#b34074" strokeWidth="3" />
      <path d="M18 28L37 16M17 37Q30 26 50 22M17 46Q31 34 54 30M23 51L47 39M47 14L65 28M43 77Q48 66 61 58" stroke="#ffcccf" strokeWidth="3.5" />
    </g>
    <path d="M10 42Q6 36 14 29Q35 51 85 46Q88 59 77 67Q33 71 10 42Z" fill="#fce7ca" stroke="#bf6f70" />
    <path d="M44 49C41 42 31 50 43 58C56 54 51 44 44 49Z" fill="#e95d86" stroke="none" />
  </>
}

const toys = { ball: Ball, duck: Duck, bunny: Bunny, train: Train, plane: Plane, top: Top, block: Block, yarn: Yarn }

export const PetPlaything = React.memo(function PetPlaything({ item }: { item: Plaything }) {
  const id = React.useId()
  const [light, mid, shade] = enamel[item]
  const Shape = toys[item]
  return <svg className="pet-plaything" data-plaything={item} aria-hidden="true" focusable="false"
    viewBox="0 0 96 96" fill={`url(#${id})`} stroke="#604363" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <radialGradient id={id} cx=".33" cy=".22" r=".86">
        <stop stopColor={light} /><stop offset=".63" stopColor={mid} /><stop offset="1" stopColor={shade} />
      </radialGradient>
    </defs>
    <Shape />
  </svg>
})
