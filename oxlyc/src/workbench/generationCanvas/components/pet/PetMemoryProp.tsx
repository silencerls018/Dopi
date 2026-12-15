import React from 'react'
import garden from '../../../../assets/canvas-pet/garden.webp'
import type { Choice, Drawing } from './petPost'
import './petMemoryProp.css'

type Variant = Pick<Drawing, 'variant'> & { choice?: Choice }
const star = 'M0 -13Q1 -14 5 -5L13 -4Q15 -3 8 3L9 11Q9 13 0 8L-8 12Q-10 12 -8 3L-14 -3Q-15 -5 -5 -5Z'
const heart = 'M0 5C-13 -2 -4 -10 0 -4C4 -10 13 -2 0 5Z'
const glint = 'M0 -5Q1 -1 4 0Q1 1 0 5Q-1 1 -4 0Q-1 -1 0 -5Z'

function Smile({ closed }: { closed?: boolean }) {
  return <g stroke="#673e51" fill="none">
    <path d="M-6 1h.5M5.5 1h.5" stroke="#fb8a99" strokeWidth="2.2" />
    <path d={closed ? 'M-6 -1q1 -2 2 0M4 -1q1 -2 2 0' : 'M-4 -1.7v.8M4 -1.7v.8'} strokeWidth="1.6" />
    <path d="M-1.3 .2q1.3 2.3 2.6 0" />
  </g>
}

function Bunny({ asleep = false }: { asleep?: boolean }) {
  return <g fill="#fffaf6" stroke="#a36579">
    <path d="M-7 -5C-18 -20 -5 -24 -2 -8H2C4 -24 17 -20 7 -5C20 10 -19 10 -7 -5Z" />
    <path d="M-8 -15l2 6M8 -15l-2 6" stroke="#ffa4b4" strokeWidth="2.6" />
    <Smile closed={asleep} />
  </g>
}

function Garden({ variant }: Variant) {
  return <>
    <g className="pet-prop-stem">
      <g stroke="#508c75" fill="#a2e398">
        <path d="M22 35L22 20M22 34Q9 35 7 25Q18 24 22 34ZM22 32Q26 21 38 22Q34 33 22 32Z" strokeWidth="2" />
      </g>
      {variant ? <g transform="translate(22 17) rotate(-10)" stroke="#845c9f" fill="#ceadf9">
        <path d="M-1 -2Q-18 -14 -14 5Q-12 10 0 3Q15 12 14 3Q16 -14 1 -2Z" />
        <path d="M-11 -4q2 -1 6 2M6 -3l4 -1" stroke="#fff1ff" strokeWidth="2" />
        <circle r="4.5" fill="#ffb1d2" /><circle cx="-1" cy="-1.5" r="1.4" fill="white" stroke="none" />
      </g> : <g transform="translate(22 16) scale(.87)" fill="#ffdc6e" stroke="#cc8054">
        <path d={star} /><path d="M0 -8l-3 6l-6 .5" stroke="#fff7b7" strokeWidth="2.4" />
      </g>}
    </g>
    <g fill="#ffc2b5" stroke="#aa5d68">
      <path d="M11 36L14 46Q21 49 30 46L33 36" />
      <rect x="9" y="32" width="26" height="5.5" rx="2" fill="#f58591" />
      <path d={heart} transform="translate(22 42) scale(.59)" fill="#fff5ed" stroke="none" />
    </g>
  </>
}

function Director({ variant }: Variant) {
  if (variant) return <>
    <path d="M2 43q11 7 13 0t-6 -4q-4 5 14 4" stroke="#ac9aca" strokeWidth="1.5" strokeDasharray="2 3" />
    <g className="pet-prop-flight" stroke="#7463a3">
      <path d="M43 19L2 27L16 35Z" fill="#eee2ff" />
      <g transform="translate(21 23) rotate(-14) scale(.85)"><Bunny /></g>
      <path d="M43 19L11 32L13 41L19 36" fill="#b395e5" />
      <path d="M43 19L15 34L31 41Z" fill="#fcf5ff" />
      <path d="M35 27L30 38L22 35" fill="#e2c4ff" stroke="none" />
      <path d="M16 33l.5 1m5 -4l.5 1" stroke="#bd80a0" strokeWidth="5.2" />
      <path d="M16 33l.5 1m5 -4l.5 1" stroke="white" strokeWidth="3.4" />
    </g>
  </>
  return <>
    <g transform="translate(22 18) scale(.93)"><Bunny /></g>
    <rect x="7" y="26" width="31" height="20" rx="3" fill="#5b6a91" stroke="#45436f" />
    <path d="M12 37H33M12 41H24" stroke="#fff2da" strokeWidth="1.8" />
    <g className="pet-prop-clap">
      <rect x="6" y="25" width="33" height="8" rx="1.5" fill="#363453" stroke="#ede8ff" />
      <path d="M11 27l-3 4m12 -4l-3 4m12 -4l-3 4m11 -4l-3 4" stroke="white" strokeWidth="3.2" />
    </g>
  </>
}

function Sky({ variant }: Variant) {
  return <>
    <g strokeWidth="3">
      <path d="M7 27C7 0 38 0 38 27" stroke="#ffa0b6" />
      <path d="M10 27C10 4 35 4 35 27" stroke="#ffe286" />
      <path d="M13 27C13 9 32 9 32 27" stroke="#8fe2c3" />
    </g>
    {variant ? <g className="pet-prop-bob">
      <g transform="translate(22 29) scale(1.25)"><Bunny /></g>
      <path d="M10 44C-4 43 2 25 12 32Q18 30 20 37Q24 32 29 35C34 24 47 37 40 42Q31 47 10 44Z" fill="#f0edff" stroke="#9c8ecb" />
      <path d="M7 38q0 -3 4 -3m22 2q3 -3 4 -1" stroke="white" strokeWidth="3" />
    </g> : <>
      <g className="pet-prop-bob" stroke="#587d9f">
        <path d="M25 34Q32 35 33 29Q27 26 30 19Q36 20 36 25Q37 20 43 21Q44 27 38 29Q37 40 24 41" fill="#74c5f4" />
        <path d="M34 36Q29 44 16 44C-4 44 0 21 10 24C14 16 28 20 29 31L34 33" fill="#fffdf9" />
        <path d="M9 40Q16 44 27 39L25 36Q31 37 28 41Q17 47 9 40" fill="#b7e3ff" stroke="none" />
        <g transform="translate(15 32)"><Smile /></g>
      </g>
      <path className="pet-prop-spray" d="M16 16q-2 -6 -7 -5M17 17q2 -5 6 -6M5 14l-1 2m22 -3l1 2" stroke="#67bff6" strokeWidth="2.6" />
    </>}
  </>
}

function Cottage({ variant }: Variant) {
  return <g fill="#fff4db" stroke="#ac655c">
    <path d="M7 25V46H37V25L22 12Z" />
    <path d="M11 46V36a5 5 0 0 1 10 0V46" fill="#92debf" stroke="#618879" />
    <path d="M18 39v.3" strokeWidth="2" />
    <rect x="24" y="28" width="10" height="11" fill={variant ? '#9edffa' : '#ffce4c'} />
    <path d="M29 28v11M24 33h10" stroke="#fffdf3" />
    <path d="M29 18V9h5v14" fill="#e19777" />
    <path d="M3 25L21 10Q22 9 24 10L41 25L38 29L22 16L6 29Z" fill="#fa7985" />
    {variant ? <g className="pet-prop-stem">
      <path d="M39 46q-6 -6 0 -16Q31 21 24 24" stroke="#62a278" strokeWidth="3" />
      <path d="M26 24h.5M37 29h.5M36 40h.5" stroke="#cf6686" strokeWidth="6" />
      <path d="M26 24h.5M37 29h.5M36 40h.5" stroke="#ffc4cb" strokeWidth="4" />
    </g> : <g className="pet-prop-rise"><path transform="translate(31 3) scale(.73)" d={heart} fill="#f6819e" stroke="#ed5f84" /></g>}
  </g>
}

function Dream({ variant }: Variant) {
  if (variant) return <>
    <path d="M3 45q5 3 10 0t10 0t10 0t9 0" stroke="#81d8ff" strokeWidth="2.5" />
    <g className="pet-prop-bob">
      <path d="M23 34V6L39 27L23 26" fill="#fff7db" stroke="#9570ae" />
      <path d="M23 6L11 10L23 14Z" fill="#ff9bac" stroke="#bb6583" />
      <path d={star} transform="translate(14 27) scale(.75)" fill="#ffdc5e" stroke="#b87555" strokeWidth="2" />
      <g transform="translate(14 27) scale(.77)"><Smile closed /></g>
      <path d="M4 33Q23 35 41 31L34 42Q30 44 13 43Q7 40 4 33Z" fill="#ff9cbd" stroke="#ad5884" />
      <path d="M13 38h.4m7 -.1h.4m7 -.2h.4" stroke="#fff5e7" strokeWidth="3.2" />
    </g>
  </>
  return <>
    <path d="M4 7H39" stroke="#b693d9" strokeWidth="3.5" />
    <g className="pet-prop-hang">
      <path d="M10 8V40H34V8" stroke="#99669a" strokeWidth="2" />
      <path d="M24 12C-2 13 5 49 28 38Q32 36 33 30C20 35 14 21 24 12Z" fill="#ffdb75" stroke="#cd805e" />
      <g transform="translate(26 30) rotate(15) scale(.68)"><Bunny asleep /></g>
      <rect x="7" y="39" width="30" height="4.5" rx="2" fill="#f9b791" stroke="#9e6277" />
    </g>
    <path d={glint} transform="translate(35 9)" fill="#ffe872" />
  </>
}

function Strawberry() {
  return <g fill="#f35971" stroke="#ae4d62">
    <path d="M0 5Q-9 -2 -4 -4Q-2 -5 0 -4Q5 -6 5 -1Q5 2 0 5Z" />
    <path d="M-4 -5Q0 -2 4 -5M0 -4v-2" stroke="#74bd74" strokeWidth="2.5" />
    <path d="M-2 -1v.5M1 1v.2" stroke="#fff9d8" />
  </g>
}

function Feast({ picnic, drinks }: { picnic: boolean; drinks: boolean }) {
  return <>
    <path d="M3 45Q21 39 42 45L40 49H5Z" fill="#ffede6" stroke="#e78c9a" />
    <path d="M7 47h30" stroke="#f5949e" strokeDasharray="4 3" strokeWidth="3" />
    {drinks ? <>
      {[12, 33].map((x, index) => <g key={x} transform={`translate(${x} 0) scale(${index ? -1 : 1} 1)`}>
        <g className="pet-prop-toast" stroke={picnic ? '#b17651' : '#a46889'}>
          {!picnic && <path d="M-7 10h6L2 25" stroke="#6da3ee" strokeWidth="3" />}
          <path d="M-8 19H8L6 43Q2 46 -6 43Z" fill={picnic ? '#ffdc74' : '#ffadbd'} />
          <path d="M-7 20H7L6 24Q0 27 -7 24Z" fill="#fffef8" stroke="none" />
          {picnic ? <>
            <circle cx="-4" cy="18" r="6" fill="#fff5c8" stroke="#f5b14c" strokeWidth="2" />
            <path d="M-4 14v8M-8 18h8M-7 15l6 6m0 -6l-6 6" stroke="#ffbd51" />
            <path className="pet-prop-spray" d="M2 36v.5m-3 -6v.2M4 16v.5M0 8v.5" stroke="#fff9df" strokeWidth="3" />
          </> : <>
            <g transform="translate(-4 21)"><Strawberry /></g>
            <g transform="translate(0 34) scale(.79)"><Smile closed={!index} /></g>
          </>}
        </g>
      </g>)}
      <g className="pet-prop-rise"><path d={picnic ? glint : heart} transform="translate(22.5 11) scale(.83)" fill={picnic ? '#ffce47' : '#fe6287'} stroke="white" /></g>
    </> : <>
      <ellipse cx="22" cy="42" rx="19" ry="4" fill="#e0f5ff" stroke="#748cba" />
      {picnic ? <>
        {[0, 1].map(i => <g key={i} transform={`translate(${i ? 40 : 4} 0) scale(${i ? -1 : 1} 1)`}>
          <g className={i ? 'pet-prop-share' : ''} stroke="#bb7953">
            <path d="M1 30L15 19L18 42H1Z" fill="#ffd391" />
            <path d="M2 36Q6 33 9 38L16 36" stroke="#77ae5a" strokeWidth="4" />
            <path d="M2 35L16 33" stroke="#ff8941" strokeWidth="4" />
            <path d="M0 31L13 15Q16 13 16 18L18 31Z" fill="#fff4cf" />
            {i === 1 && <g stroke="#9d6180">
              <path d="M2 17C3 8 11 9 12 14C17 20 9 22 7 20Q-1 22 2 17Z" fill="#fffaf8" />
              <path d="M5 17l.5 2m3 -2l.5 2" stroke="#efadbc" />
            </g>}
          </g>
        </g>)}
      </> : <>
        <rect x="7" y="25" width="30" height="17" rx="4" fill="#ffda8e" stroke="#b16c61" />
        <path d="M8 38H36" stroke="#ff8993" strokeWidth="2.8" />
        <path d="M6 26C6 15 38 15 38 26Q38 30 34 28Q30 33 28 27Q21 29 17 27Q14 35 11 28Q6 30 6 26" fill="white" stroke="#b16c61" />
        <g transform="translate(22 33)"><Smile /></g>
        {[13, 31, 22].map(x => <g key={x} transform={`translate(${x} ${x === 22 ? 16 : 20})`}>
          <g className={x === 22 ? 'pet-prop-bob' : ''}><Strawberry /></g>
        </g>)}
      </>}
    </>}
  </>
}

function Lantern({ variant, choice }: Variant) {
  const shade = variant === 1 && choice === 0
  const lift = variant === 0 && choice === 0
  return <>
    <path d="M5 46V13Q5 6 12 6H26Q35 6 33 11" stroke="#936182" strokeWidth="3" />
    <path d="M5 45V13Q5 6 12 6H26" stroke="#ffdb95" />
    <g transform={lift ? 'translate(0 -6)' : undefined}>
    <g className="pet-prop-hang">
      <path d="M24 6V19M24 35V44" stroke="#df8c50" strokeWidth="2.3" />
      <circle cx="24" cy="45" r="2" fill="#ff8c66" />
      <g transform="translate(24 26)" className={shade ? undefined : 'pet-prop-light'}>
        {variant ? <>
          <path d="M-6 -9C-4 -18 6 -18 7 -9C16 -11 18 -1 11 2C18 9 8 16 4 10Q-1 19 -6 10C-15 14 -18 4 -11 1C-18 -2 -14 -13 -6 -9Z" fill="#ff94bc" stroke="#b94b77" />
          <circle r="8" fill="#fff398" stroke="#eb875e" />
        </> : <>
          <path d={star} transform="scale(1.16)" fill="#ffbd48" stroke="#ce7050" />
          <path d={star} transform="scale(.87)" fill="#ffe576" />
        </>}
        <Smile closed />
        <path d="M-5 -5l2 -1" stroke="#fffeed" strokeWidth="2.5" />
      </g>
    </g>
      {shade && <g data-pet-leaf="" stroke="#407756">
        <path d="M9 20Q17 -1 42 15Q34 25 24 19Q19 16 9 20Z" fill="#92d496" />
        <path d="M11 18Q20 10 36 15M22 14l5 4" stroke="#548b61" />
        <circle cx="31" cy="12" r="2" fill="#e8fff0" stroke="none" />
      </g>}
    </g>
    {choice === 1 && (variant ? <path d="M28 46h2m4 -3h2m4 2h2" stroke="#fff6e9" strokeWidth="2" />
      : <g transform="translate(35 43) scale(.73)"><Bunny /></g>)}
    {!shade && <path d={glint} transform="translate(39 11) scale(.7)" fill="#ffda78" />}
  </>
}

function Seaside({ variant }: Variant) {
  if (variant) return <>
    <g className="pet-prop-kite">
      <path d="M14 44Q9 38 23 34L27 24" stroke="#7497ce" strokeWidth="1.7" />
      <g transform="rotate(-17 23 23)" fill="#fa6674" stroke="#ae4968">
        <path className="pet-prop-fin" d="M16 20L4 12L6 21L3 31L16 25" fill="#ff9887" />
        <path d="M12 22Q23 4 40 20Q43 22 38 25Q25 35 12 22Z" />
        <path d="M15 21Q26 29 39 21Q25 34 15 22" fill="#ffe097" stroke="none" />
        <path d="M21 16L18 21L21 23L24 19" fill="#fff2b4" />
        <circle cx="32" cy="19" r="3.6" fill="white" /><circle cx="33" cy="19" r="1.8" fill="#522951" stroke="none" />
      </g>
    </g>
    <rect x="5" y="40" width="14" height="6" rx="2" fill="#ffcc94" stroke="#a66770" />
  </>
  return <>
    <g className="pet-prop-stem">
      <path d="M20 45C4 38 -1 27 6 26Q5 19 13 20Q17 12 23 17Q31 11 34 21Q41 19 40 28Q47 32 25 45Z" fill="#ffafac" stroke="#be627b" />
      <path d="M20 40L10 25M21 39L17 21M24 39L28 20M26 40L36 26" stroke="#ffe7c3" strokeWidth="2.5" />
      <path d="M22 39V21M17 38L8 29M28 39L38 31" stroke="#e77889" />
      <circle cx="22" cy="41" r="5" fill="#fff5f0" stroke="#c36b8e" /><circle cx="24" cy="40" r="2" fill="#d4e6ff" />
    </g>
    <path className="pet-prop-rise" d="M29 11a3 2.5 -20 1 0 0 1V5L37 3V9a3 2.5 -20 1 0 0 1V3L29 5Z" fill="#a797ff" stroke="#8870d6" />
  </>
}

const props = {
  garden: Garden, bunny: Director, sky: Sky, studio: Cottage, dream: Dream,
  berry: ({ variant }: Variant) => <Feast picnic={false} drinks={!!variant} />,
  lantern: Lantern, seaside: Seaside,
  picnic: ({ variant }: Variant) => <Feast picnic drinks={!!variant} />,
}

// This sits on the garden button, outside its hit area and outside the canvas transform.
export function PetMemoryProp({ page, playing }: { page: Drawing & { choice?: Choice }; playing: boolean }) {
  const Prop = props[page.kind]
  return <svg key={page.kind + page.variant} data-pet-memory-prop={page.kind + '-' + page.variant} data-prop-playing={playing || undefined}
    data-pet-prop-choice={page.choice}
    width="46" height="54" viewBox="0 0 46 54" aria-hidden="true" focusable="false"
    strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" fill="none">
    <image x="-3" y="30" width="56" height="28" href={garden} preserveAspectRatio="none" />
    <ellipse cx="22" cy="46" rx="16" ry="2.5" fill="#684531" opacity=".18" />
    <Prop variant={page.variant} choice={page.choice} />
  </svg>
}
