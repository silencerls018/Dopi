import React from 'react'
import type { PetPose } from './PetSprite'
import type { Pastime } from './petPastimes'
import { PetPlaything } from './PetPlaything'
import './petPastimes.css'

type Props = { pose: PetPose }
const star = 'M0 -5 1.5 -1.8 5 -1 2.3 1.2 3 4.5 0 3 -3 4.5 -2.3 1.2 -5 -1 -1.5 -1.8Z'

function Bubbles({ pose }: Props) {
  const id = React.useId()
  const soap = <>
    <circle r="9" fill={`url(#${id})`} stroke="#d7f8ff" strokeWidth="1.1" />
    <path d="M-6 -2Q-5 -5 -2 -6M4 5L5 4" stroke="white" strokeWidth="1.8" />
    <path d="M-6 4Q-4 7 0 7" stroke="#ffbdd8" />
  </>
  return <>
    <defs><radialGradient id={id} cx=".43" cy=".38" r=".66">
      <stop stopColor="#fff" stopOpacity=".1" />
      <stop offset=".5" stopColor="#8deeff" stopOpacity=".27" />
      <stop offset=".8" stopColor="#d0a7ff" stopOpacity=".8" />
      <stop offset="1" stopColor="#ffda99" />
    </radialGradient></defs>
    <g fill="#9fe7ed" stroke="#effcff" strokeWidth="1.3">
      <rect x="10" y="78" width="14" height="16" rx="4" />
      <path d="M12 76H22V79H12Z" fill="#ff9ebc" />
      <path d="M14 83V88" strokeWidth="2.2" />
    </g>
    {pose === 'toyPick' && <path d="M17 77Q27 71 40 83" stroke="#ff8fae" strokeWidth="2.7" />}
    {pose === 'toyCup' && <g stroke="#fd8caa" strokeWidth="2.5">
      <path d="M52 50 49 59" />
      <circle cx="53" cy="45" r="4.8" />
      <path d="M52 50 49 59" stroke="#fff2a4" strokeWidth="1" />
    </g>}
    {(pose === 'toyCup' || pose === 'reachOut') && <g>
      <g className="pet-soap">{soap}</g>
      <g className="pet-soap pet-soap--tiny">{soap}</g>
      <g className="pet-soap pet-soap--late">{soap}</g>
    </g>}
    {pose === 'nose' && <g className="pet-soap--nose">{soap}</g>}
    {pose === 'reach' && <g className="pet-soap--palm">{soap}</g>}
    {pose === 'toyWatch' && <g className="pet-soap--sky">{soap}</g>}
    {(pose === 'blink' || pose === 'sneeze') && <path className="pet-magic-poof" d="M34 43H29M64 43H69M39 53L35 57M58 53L62 57" stroke="#ffefae" strokeWidth="2.3" />}
  </>
}

function Tower({ pose }: Props) {
  const count = pose === 'toyCup' ? 0 : pose === 'land' || pose === 'toyPick' ? 1 : pose === 'reachOut' || pose === 'pout' ? 2 : 3
  const falling = pose === 'flail' || pose === 'toyLaugh'
  return <>
    <g className={pose === 'toyInnocent' ? 'pet-tower-wobble' : undefined}>
      {['#83e2d6', '#ffc47b', '#ff98ba'].slice(0, count || 1).map((color, i) =>
        <g key={color} transform={count ? `translate(${19 + i * 2} ${86 - i * 17})` : 'translate(49 58)'}>
          <g className={!count ? undefined : falling ? 'pet-block-fall' : 'pet-block-stack'}>
            <rect x="-9" y="-9" width="18" height="18" rx="3" fill={color} stroke="#fff7d9" strokeWidth="1.6" />
            <path d="M-7 5V6Q-7 7 -6 7H6Q7 7 7 6V-5" stroke="#6a436c" opacity=".4" strokeWidth="2" />
            <path d={star} stroke="#b4796f" strokeWidth=".7" fill="#fffadd" />
          </g>
        </g>)}
      {pose === 'cheer' && <g className="pet-block-stack">
        <path d="M23 44V25" stroke="#fff7cc" strokeWidth="1.8" />
        <path d="M23 25L8 31L23 35Z" fill="#ff7da7" stroke="#fff7dd" strokeWidth="1.5" />
      </g>}
    </g>
  </>
}

function Drum({ pose }: Props) {
  return <>
    <g className={pose === 'reachOut' ? 'pet-drum-hit' : undefined}>
      <path d="M30 69V84C30 92 68 92 68 84V69" fill="#ef849e" stroke="#fff9df" strokeWidth="1.6" />
      <path d="M31 72 36 86 44 74 51 88 58 74 64 86 67 72" stroke="#fff0a3" strokeWidth="2" />
      <ellipse cx="49" cy="69" rx="19.5" ry="6.2" fill="#fff5cb" stroke="#7ed7da" strokeWidth="2.6" />
      <path d="M30 84Q49 94 68 84" stroke="#83e8e3" strokeWidth="2.8" />
    </g>
    {(pose === 'brace' || pose === 'reachOut') && [1, -1].map(side =>
      <g key={side} transform={`translate(49 0) scale(${side} 1) translate(-17 53)`}>
        <g className={pose === 'reachOut' ? 'pet-mallet' : undefined} style={{ animationDelay: side === 1 ? '0s' : '-.48s' }}>
          <path d="M-2 1 10 -8" stroke="#fff1b7" strokeWidth="3.1" />
          <circle cx="10" cy="-8" r="3.8" fill="#ff9eb8" stroke="#fff9dd" />
        </g>
      </g>)}
    {pose === 'reachOut' && <g className="pet-drum-sounds" stroke="#ffefae" strokeWidth="2">
      <path d="M24 66 17 62M23 72H13M74 66 81 62M75 72H85" />
    </g>}
    {(pose === 'reachOut' || pose === 'toyToe') && [1, -1].map(side =>
      <g key={side} transform={`translate(${49 + side * 34} 58)`}>
        <path d="M1 0a4 3 0 1 1 0-.2V-12l6 2v4l-5-2v8Z" className="pet-playing-note"
          style={{ animationDelay: side < 0 ? '0s' : '.8s' }} stroke="#fff7dc" fill={side < 0 ? '#ef95aa' : '#6ccadd'} />
      </g>)}
  </>
}

function Magic({ pose }: Props) {
  if (pose === 'hug' || pose === 'bouquet' || pose === 'crown') return null
  const duck = pose === 'reachOut' || pose === 'pout' || pose === 'wink'
  const revealed = pose === 'toyHug' || pose === 'giggle' || duck
  return <>
    <ellipse cx="49" cy="70" rx="22" ry="5.6" fill="#514069" stroke="#f5c97a" strokeWidth="2" />
    {(revealed || pose === 'toyPick' || pose === 'nose') && <g className={revealed ? 'pet-hat-bunny' : 'pet-hat-ears'}>
      <svg x="35" y="44" width="28" height="28"><PetPlaything item={duck ? 'duck' : 'bunny'} /></svg>
    </g>}
    <path d="M27 70Q49 79 71 70L65 74 63 90Q49 95 35 90L33 74Z" fill="#7350ad" stroke="#fff2cd" strokeWidth="1.6" />
    <path d="M35 80Q49 84 63 80" stroke="#ff8fad" strokeWidth="5" />
    <path d={star} transform="translate(49 83)" fill="#ffd77a" stroke="#fff8d8" />
    {(revealed || pose === 'sneeze') && <path className="pet-magic-poof" d="M24 58 17 55M30 47 26 41M74 58 81 55M68 47 72 41" stroke="#ffefae" strokeWidth="2.2" />}
  </>
}

function Pinwheel({ pose }: Props) {
  const dropped = pose.startsWith('spin') || pose === 'pout' || pose === 'sneeze' || pose === 'toyWatch'
  return <g className={dropped ? 'pet-pinwheel-drop' : undefined}
    transform={pose === 'inhale' ? 'translate(3 3)' : pose === 'toyPick' ? 'translate(9 35)' : undefined}>
    <path d={pose === 'inhale' ? 'M18 25 37 45' : 'M18 25 28 47'} stroke="#fff1af" strokeWidth="3" />
    <g transform="translate(18 25)">
      <g className={pose === 'inhale' || pose === 'toyPick' || dropped ? undefined : 'pet-pinwheel'}>
        {['#f995b3', '#ffd474', '#64d9d8', '#b7a1ff'].map((fill, i) =>
          <g key={fill} transform={`rotate(${90 * i})`}>
            <path d="M0 0 -10 -11Q-3 -16 6 -11L2 -1Z" fill={fill} stroke="#fff6e1" strokeWidth="1.2" />
            <path d="M0 0 -10 -11Q-1 -11 0 0" fill="#82416e" fillOpacity=".28" stroke="none" />
          </g>)}
        <circle r="3.5" fill="#ffe497" stroke="#fff7d9" />
      </g>
    </g>
  </g>
}

function Pond() {
  return <>
    <ellipse cx="49" cy="89" rx="40" ry="8" stroke="#bcf9ff" fill="#6eddef" fillOpacity=".75" />
    <path className="pet-pond-ripples" d="M14 89Q16 86 25 86M84 89Q80 92 72 92" stroke="#fff" strokeWidth="1.6" />
  </>
}

function Goldfish({ pose }: Props) {
  const scooping = pose === 'toyPick'
  const lifting = pose === 'toyHug'
  const free = pose === 'reachOut' || pose === 'wave'
  const motion = lifting ? 'pet-fish-lift' : scooping ? 'pet-fish-swim' : free ? 'pet-fish-return' : 'pet-fish-circle'
  return <>
    <Pond />
    {(scooping || lifting || pose === 'toyCup') && <g className={lifting ? 'pet-fish-lift' : scooping ? 'pet-fish-scoop' : undefined}>
      <path d="M48 62 37 59" stroke="#ffcf8b" strokeWidth="4" />
      <ellipse cx="61" cy="61" rx="14" ry="9" fill="#fff6f8" fillOpacity=".8" stroke="#ff98b3" strokeWidth="2.5" />
    </g>}
    <g className={motion}>
      <path d="M54 61 49 56Q47 61 49 66ZM54 61C55 53 67 53 69 60Q69 67 60 66Q55 65 54 61" stroke="#ffe6b6" fill="#ff8956" />
      <path d="M59 57Q63 60 59 64" stroke="white" strokeWidth="2" />
      <circle cx="65" cy="60" r="1.4" fill="#5d3b55" stroke="none" />
    </g>
  </>
}

function Hoop({ pose }: Props) {
  const fallen = pose === 'toyPick' || pose === 'giggle'
  return <g className={fallen ? 'pet-hoop-fell' : pose === 'brace' ? undefined : 'pet-hoop-spin'}>
    <path d="M20 57C-20 72 119 72 78 57" stroke="#fff3c6" strokeWidth="5" />
    <path d="M20 57C-20 72 119 72 78 57" stroke="#fe8cb6" strokeWidth="3" />
    <path className="pet-hoop-bands" d="M20 57C-20 72 119 72 78 57" stroke="#7cede3" strokeWidth="3" strokeDasharray="6 9" />
  </g>
}

function Kite({ pose }: Props) {
  const landing = pose === 'toyPick' || pose === 'toyLaugh'
  const holding = pose === 'toyWindup' || pose === 'toyHug' || pose === 'toyCup'
  const motion = pose === 'toyThrow' ? 'pet-kite-launch' : pose === 'flail' ? 'pet-kite-fall'
    : holding || landing ? undefined : 'pet-kite-fly'
  const offset = landing ? 'translate(-25 58)' : pose === 'toyWindup' ? 'translate(-47 29)' : holding ? 'translate(-26 41)' : 'translate(27 -1) scale(.73)'
  const grip = pose === 'toyWatch' ? 'M27 65' : pose === 'wave' ? 'M24 45' : pose === 'cheer' ? 'M73 43' : 'M68 54'
  return <>
    {motion === 'pet-kite-fly' && <path d={grip + 'Q92 78 82 15'} stroke="#fff5d0" strokeWidth="1.5" />}
    <g transform={offset}>
      <g className={motion}>
        {!landing && <path d="M75 36q13 4 8 10t2 8" className="pet-kite-tail" stroke="#fff0ba" strokeWidth="1.7" />}
        <path d="M75 6 89 19 75 38 61 19Z" fill="#ffb6cd" stroke="#fff8df" strokeWidth="2" />
        <path d="M75 7V19H62ZM75 19H88L75 37Z" fill="#7adddc" stroke="none" />
        <path d={star} transform="translate(75 20)" fill="#ffe373" stroke="#fff9e5" />
        <path d="M70 34 79 39V34L70 39Z" fill="#ff96ab" stroke="#fff4cd" />
      </g>
    </g>
  </>
}

function Flowers({ pose }: Props) {
  const blooming = !['toyCup', 'toyPick', 'can', 'pour', 'think'].includes(pose)
  return <>
    {pose === 'pour' && <g className="pet-plant-rain" fill="#9decff" stroke="#e9fdff">
      <ellipse cx="83" cy="67" rx="1.7" ry="2.6" /><ellipse cx="78" cy="70" rx="1.5" ry="2.4" />
    </g>}
    <g className={blooming ? 'pet-plant-grow' : undefined}>
      <path d="M79 82Q75 74 79 62" stroke="#69bf79" strokeWidth="2.5" />
      <path d="M78 75Q68 63 64 69Q67 77 78 75ZM78 77Q82 66 91 70Q90 78 78 77Z" stroke="#d5fb9a" fill="#70d695" />
      <g transform="translate(79 61)">
        {blooming && [0, 60, 120, 180, 240, 300].map(angle =>
          <ellipse key={angle} transform={`rotate(${angle})`} cy="-6" rx="3.7" ry="5.5" fill="#ff97b6" stroke="#fff8ef" />)}
        <circle r="4.3" fill={blooming ? '#ffe375' : '#b5e97c'} stroke="#ffface" />
      </g>
    </g>
    <path d="M67 80H92L89 93Q80 96 70 93Z" fill="#eb9876" stroke="#fff5d8" strokeWidth="1.6" />
    <rect x="66" y="78" width="27" height="5.5" rx="2" fill="#ffc796" stroke="#fff4e2" />
    <path d="M79 87C76 82 71 88 79 92C87 88 82 82 79 87Z" fill="#fff1df" stroke="none" />
  </>
}

function Boat({ pose }: Props) {
  const paper = pose === 'study' || pose === 'examine'
  const motion = pose === 'toyCup' || pose === 'toyHug' ? undefined
    : pose === 'toyPick' ? 'pet-paper-launch' : pose === 'sneeze' || pose === 'flail' ? 'pet-paper-storm' : 'pet-paper-sail'
  return <>
    <Pond />
    {paper ? <path d="M38 52 49 63 60 52M38 64 49 53 60 64" stroke="#cd99b9" strokeDasharray="2 2" /> :
      <g className={motion}>
        <path d="M39 59 49 47 60 59Z" fill="#fff3bb" stroke="#bc8868" />
        <path d="M32 56 50 60 66 56 59 66H39Z" fill="#f4fbff" stroke="#8091d0" strokeWidth="1.5" />
        <path d="M32 56 50 60 39 66Z" fill="#b7d7fb" stroke="#8091d0" />
        <path d="M49 47V60" stroke="#cf9074" />
        <circle cx="55" cy="62" r="1.8" fill="#fb8da5" stroke="none" />
      </g>}
  </>
}

const props = {
  bubbles: Bubbles, tower: Tower, drum: Drum, magic: Magic, pinwheel: Pinwheel, goldfish: Goldfish, hoop: Hoop,
  kite: Kite, flowers: Flowers, boat: Boat,
}

export const PetPastime = React.memo(function PetPastime({ kind, pose }: Props & { kind: Pastime }) {
  const Prop = props[kind]
  return <svg data-pet-pastime={kind} aria-hidden="true" focusable="false" viewBox="0 0 98 98"
    fill="none" stroke="#784768" strokeLinecap="round" strokeLinejoin="round">
    <Prop pose={pose} />
  </svg>
})
