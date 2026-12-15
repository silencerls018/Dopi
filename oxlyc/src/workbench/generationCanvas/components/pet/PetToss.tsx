import React from 'react'
import { PetGlass } from './PetGlass'
import type { Toss, TossProp } from './petMischief'
import './petToss.css'

const colors = {
  brick: ['#ffb08c', '#ff756a', '#df395e'],
  bomb: ['#b9abff', '#7263c5', '#382d74'],
  hammer: ['#fff3fb', '#ff99ca', '#e35595'],
  duck: ['#fff9ab', '#ffdb43', '#ff9e26'],
  bunny: ['#fffdfa', '#ffeff8', '#dfadd9'],
}
const impactAngle = { brick: -13, bomb: 14, hammer: 33, duck: -4, bunny: 5 }

const star = 'M0 -10L3 -3.5L10 -3L5 2L6 9L0 5.5L-6 9L-5 2L-10 -3L-3 -3.5Z'
const shine = 'M0 -7Q1 -1 5 0Q1 1 0 7Q-1 1 -5 0Q-1 -1 0 -7Z'

function Sticker({ d }: { d: string }) {
  return <>
    <path d={d} stroke="#fffaf1" strokeWidth="5" />
    <path d={d} />
  </>
}

function Face({ light = false }: { light?: boolean }) {
  return <g stroke={light ? '#fffbf1' : '#512b48'} fill="none">
    <path d="M-16 5h4M12 5h4" stroke={light ? '#ff96c4' : '#ff8294'} strokeWidth="4" />
    <path d="M-10 -1v2M10 -1v2" strokeWidth="4.6" />
    <path d="M-3 3Q0 8 3 3" />
  </g>
}

function Toy({ item }: { item: TossProp }) {
  switch (item) {
    case 'brick': return <g transform="rotate(16 50 50)">
      <Sticker d="M9 43Q9 39 13 37L28 27Q31 25 36 25H85Q91 25 91 31V55Q91 59 88 61L72 73Q69 75 65 75H15Q9 75 9 69Z" />
      <path d="M12 39L30 27Q31 26 36 26H85Q90 26 88 29L72 41Z" fill="#ffa58b" stroke="none" />
      <path d="M72 41 89.5 29V56Q89 59 85 62L71 72Z" fill="#b82e52" stroke="none" opacity=".77" />
      {[31, 49, 67].map(x => <ellipse key={x} cx={x} cy="33" rx="6.3" ry="3.1" fill="#ab384a" stroke="#ffd2a8" strokeWidth="1.4" />)}
      <path d="M16 42H66Q70 42 70 46V63" fill="none" stroke="#ffd7b5" strokeWidth="2.6" />
      <path d="M14 48V53M65 69H59" fill="none" stroke="#ffd5bc" />
      <g transform="translate(40 57)">
        <Face />
        <path d="M-14 -7L-8 -5M14 -7L8 -5" />
      </g>
    </g>
    case 'bomb': return <g>
      <path d="M54 33Q45 5 73 15" fill="none" strokeWidth="6" />
      <path d="M54 33Q45 5 73 15" fill="none" stroke="#ffca7d" strokeWidth="3.3" />
      <Sticker d="M35 29V24Q35 20 39 20H56Q60 20 60 24V29A34 34 0 1 1 35 29Z" />
      <path d="M35 28H60" stroke="#ffb3dc" strokeWidth="4" />
      <path d="M23 47Q26 40 34 37M21 53V54" fill="none" stroke="#fff3ff" strokeWidth="4.3" />
      <g transform="translate(50 60)"><Face light /></g>
      <path d={star} transform="translate(75 16) rotate(16) scale(1.18)" fill="#ffe567" stroke="#fff5cf" />
      <path d={shine} transform="translate(29 71)" fill="#ffdb76" stroke="none" />
      <path d={shine} transform="translate(67 46) scale(.64)" fill="white" stroke="none" />
      <path d="M42 85Q54 88 66 79" fill="none" stroke="#a088ff" strokeWidth="3" />
    </g>
    case 'hammer': return <g transform="rotate(36 50 50)">
      <Sticker d="M40 55H15Q7 55 7 46V23Q7 15 15 15H25Q30 15 32 20H66Q68 15 73 15H83Q91 15 91 23V46Q91 55 83 55H73Q68 55 66 50H58V84C58 97 40 97 40 84Z" />
      <rect x="40" y="42" width="18" height="51" rx="9" fill="#79dacd" />
      <path d="M41 67L57 60M41 78L57 71M43 88L57 82" stroke="#e8ffdd" strokeWidth="4.3" />
      <rect x="25" y="16" width="48" height="38" rx="10" />
      <path d="M19 16V54M79 16V54" stroke="#ffd9eb" strokeWidth="3" />
      <path d={star} transform="translate(49 35) scale(1.28)" stroke="#ac4f69" fill="#ffdf65" strokeWidth="1.4" />
      <path d="M32 23H39M12 25V30M78 21H83M44 60V64" stroke="white" strokeWidth="3.6" />
    </g>
    case 'duck': return <g>
      <Sticker d="M14 39Q12 20 32 15Q27 7 38 12Q46 5 45 15C60 17 70 32 63 50Q80 54 87 45Q94 38 92 56C89 85 65 91 41 89Q8 85 19 57Q-6 52 14 39Z" />
      <path d="M15 38C13 44 5 39 6 48Q9 60 31 55Q39 52 34 45Q33 37 15 38Z" fill="#ff9150" />
      <path d="M8 47Q20 52 34 47" fill="none" stroke="#c44f3c" strokeWidth="1.5" />
      <circle cx="40" cy="35" r="5.3" fill="#442b44" stroke="none" />
      <circle cx="38" cy="33" r="1.9" fill="white" stroke="none" />
      <path d="M46 45H51" stroke="#ff8c79" strokeWidth="5.6" />
      <path d="M48 60C41 75 69 83 78 61Q77 57 68 60Q53 51 48 60Z" stroke="#e89526" />
      <path d="M21 29Q23 24 29 22M27 69Q27 76 35 78M54 61H59" fill="none" stroke="#fffad7" strokeWidth="4" />
    </g>
    case 'bunny': return <g>
      <Sticker d="M21 39C3 9 31 -7 40 30Q48 28 57 30C71 -5 97 12 77 39C106 79 74 90 49 90S-8 76 21 39Z" />
      <path d="M25 18L30 29M73 18L68 29" stroke="#ffadcb" strokeWidth="7" />
      <path d="M19 53Q22 46 29 43" strokeWidth="4" stroke="white" fill="none" />
      <g transform="translate(49 59) scale(1.25)"><Face /></g>
      <path d="M70 36Q80 28 81 35L82 44Q81 49 70 40Q55 47 58 35Q58 23 70 36Z" fill="#be99ff" />
      <circle cx="70" cy="38" r="4" fill="#fff3b1" />
      <path d="M29 77Q35 68 41 77M57 77Q63 68 69 77" fill="none" stroke="#c689b1" />
    </g>
  }
}

function Impact() {
  return <svg className="pet-toss__pop" viewBox="-58 -58 116 116" strokeLinejoin="round">
    <circle r="54" fill="none" stroke="#fff8dc" strokeWidth=".9" opacity=".72" />
    {[12, 46, 108, 151, 193, 237, 271, 321].map((angle, i) =>
      <g key={angle} transform={`rotate(${angle})`} stroke="white" strokeWidth=".6">
        <path d="M-9 -49L-17 -76 -8 -65Z M4 -66L8 -72 8 -68Z" fill="#b1f1ff" fillOpacity=".74" />
        <path d="M-17 -76L-12 -65 -9 -49Z" fill="#fffaff" />
        <path d={i % 3 ? shine : star} transform={`translate(15 ${-57 - i % 3 * 8}) rotate(16) scale(.58)`}
          fill={i % 3 ? '#fffaf5' : '#ffdf71'} />
      </g>)}
  </svg>
}

export const PetToss = React.memo(function PetToss({ item, fromX, fromY, xRatio, yRatio }: Toss) {
  const id = React.useId()
  const [stuck, setStuck] = React.useState(false)
  const [light, mid, shade] = colors[item]
  return <span className="pet-toss-surface" aria-hidden="true">
    <span data-pet-toss={item} data-pet-stuck={stuck || undefined} style={{
      '--x': xRatio * 100 + 'cqw', '--y': yRatio * 100 + 'cqh',
      '--from-x': fromX + 'px', '--from-y': fromY + 'px',
    } as React.CSSProperties}>
      <PetGlass angle={impactAngle[item]} />
      {!stuck && <Impact />}
      <svg className="pet-toss__toy" viewBox="0 0 100 100" fill={`url(#${id})`}
        onAnimationEnd={event => { if (event.animationName === 'pet-toss') setStuck(true) }}
        stroke="#623958" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
        <defs>
          <radialGradient id={id} cx=".35" cy=".24" r=".81">
            <stop stopColor={light} /><stop offset=".63" stopColor={mid} /><stop offset="1" stopColor={shade} />
          </radialGradient>
        </defs>
        <Toy item={item} />
      </svg>
    </span>
  </span>
})
