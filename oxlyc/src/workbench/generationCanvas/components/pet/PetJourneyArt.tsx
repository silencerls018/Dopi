import React from 'react'

export type JourneyKind = 'lantern' | 'seaside' | 'picnic'
type Version = { variant: 0 | 1 }

const glint = 'M0 -6Q1 -1 5 0Q1 1 0 7Q-1 1 -5 0Q-1 -1 0 -6'
const blossom = 'M-4 -8C-3 -14 4 -14 5 -8C11 -11 15 -4 10 0C15 5 10 12 5 8C3 14 -4 14 -5 8C-11 12 -15 4 -10 0C-16 -6 -9 -11 -4 -8Z'
const heart = 'M0 7C-17 -3 -6 -12 0 -5C5 -13 17 -5 0 7Z'
const fur = '#fffdf4'
const outline = '#a86e76'

function Smile({ happy = false }: { happy?: boolean }) {
  return <g stroke="#6c4051" fill="none">
    <path d="M-12 3l3 -1M9 3l3 -1" stroke="#ffa0a9" strokeWidth="4.2" />
    <path d={happy ? 'M-9 -1q2 -3 5 0M4 -1q3 -3 5 0' : 'M-7 -3v2M7 -3v2'} strokeWidth={happy ? 2 : 2.8} />
    <path d="M-2 1q2 3 4 0" strokeWidth="1.6" />
  </g>
}

function Bunny({ tilt, happy, sailor }: { tilt: number; happy?: boolean; sailor?: boolean }) {
  return <g stroke={outline} fill={fur}>
    <circle cx="-16" cy="21" r="6" />
    <path d="M-10 8Q-17 18 -14 25C-25 35 -5 37 -5 31Q-1 32 4 31C8 38 24 34 14 25Q17 16 9 8" />
    <path d="M-14 25q3 -2 5 0M14 25q-3 -2 -5 0" fill="none" />
    {sailor && <g stroke="#517ca4">
      <path d="M-14 11Q-9 19 0 20Q10 19 14 10L9 7L-11 6Z" fill="#63a2d7" />
      <path d="M-10 12l10 5l9 -5" stroke="#f2fcff" fill="none" strokeWidth="1.5" />
      <path d="M0 18l-6 5l1 3l5 -4l4 4l3 -3Z" stroke="#c25765" fill="#f6757f" strokeWidth="1.5" />
    </g>}
    <g transform={`rotate(${tilt})`}>
      <path d="M-14 -11C-37 -40 -15 -52 -5 -15Q0 -16 4 -15C12 -52 37 -41 14 -10C37 21 -36 23 -14 -11Z" />
      <path d="M-18 -30q2 7 7 13M17 -30q-3 5 -7 13" stroke="#ffaeb9" strokeWidth="5" />
      <Smile happy={happy} />
    </g>
  </g>
}

function Flowers({ night = false }: { night?: boolean }) {
  return <g>
    <path d="M21 76l-4 -6m8 7l2 -12m9 12l1 -9m12 10l-1 -4m102 7l5 -11m10 6l-1 -8m10 3l5 -7"
      stroke={night ? '#acdcb9' : '#78ad72'} strokeWidth="2.5" />
    {[[27, 65], [39, 74], [47, 66], [154, 69], [166, 76], [178, 61]].map(([x, y], i) =>
      <g key={x} transform={`translate(${x} ${y}) rotate(${x}) scale(${i % 2 ? .42 : .55})`}>
        <path d={blossom} fill={['#fff9ee', '#ffb6c0', '#ffdf8f'][i % 3]} />
        <circle r="4.5" fill="#f79362" />
      </g>)}
  </g>
}

function Lantern({ variant }: Version) {
  const glow = variant ? '#ffacbc' : '#ffd360'
  return <>
    <path d="M11 69Q21 41 58 61Q102 44 144 58Q169 43 192 64L183 80Q95 104 17 80" fill="#59878f" />
    <path d="M11 73Q110 53 190 74L179 85L183 88Q124 97 53 92L65 89L21 85Z" fill="#77aea1" />
    <path d="M30 84l26 -3m69 5l29 -4m-48 4l9 -1" stroke="#abd4b4" strokeWidth="3" />
    <path d="M44 15C22 17 30 49 52 32Q37 32 44 15Z" fill="#ffedab" />
    <g fill="#fff7ce">
      <path d={glint} transform="translate(18 41)" />
      <path d={glint} transform="translate(106 23) scale(.7)" />
      <path d={glint} transform="translate(163 24)" />
      <path d="M151 19l-18 7m41 7l-7 3" stroke="#fff6ca" strokeWidth="1.5" />
      <path d="M55 42h.4M24 54h.6M126 17h.2M178 48h.3M58 16h.2" stroke="#fff6ca" strokeWidth="3.4" />
    </g>
    <Flowers night />
    <ellipse cx="84" cy="85" rx="28" ry="4" fill="#527c88" />
    <ellipse cx="129" cy="82" rx="21" ry="3" fill={glow} opacity=".52" />
    <g fill={glow}>
      <circle cx="128" cy="57" r="35" opacity=".14" />
      <circle cx="128" cy="57" r="26" opacity=".25" />
    </g>
    <g transform="translate(81 50)">
      <Bunny tilt={variant ? 11 : -9} happy={!!variant} />
      <path d="M-12 13Q-3 17 11 13Q19 18 10 20Q0 23 -12 18Z" fill="#ec8292" stroke="#bd596d" />
      <path d="M-13 16l-13 4l3 3l-2 4l14 -6" fill="#ec8292" stroke="#bd596d" />
      <path d="M-13 11c10 0 12 11 3 10q-6 -1 -6 -5M13 19q15 0 12 -9q-3 -5 -12 0" fill={fur} stroke={outline} />
    </g>
    <path d="M100 67Q113 35 134 30" stroke="#864f50" strokeWidth="4" />
    <path d="M100 67Q113 35 134 30" stroke="#ffce7d" />
    <path d="M126 41L128 33L130 42M128 69v10m-3 -2l3 -5l3 5" stroke="#ffcf76" />
    <path d="M102 64c-5 2 -6 -6 -3 -8q7 -3 7 2q0 4 -4 6" stroke={outline} fill={fur} />
    <g transform="translate(128 56)">
      {variant ? <path d={blossom} transform="rotate(-8) scale(1.42)" fill="#ff8ba1" stroke="#ffe7c6" strokeWidth="1.5" />
        : <path d="M0 -17Q2 -18 6 -6L17 -4Q20 -3 10 5L12 16Q11 18 0 10Q-16 20 -12 12L-10 5Q-23 -6 -15 -5L-6 -6Z"
          stroke="#fff2b6" fill="#ffac42" />}
      <circle r="9" fill="#fff2b9" />
      <g transform="scale(.52)"><Smile happy={!variant} /></g>
    </g>
    <path d="M110 44l-4 -3m41 4l5 -5m-3 15l6 -2m-44 17l-4 4" stroke="#ffefa5" strokeWidth="2.5" />
  </>
}

function Shell() {
  return <g fill="#ffbca9" stroke="#ce746c">
    <path d="M-5 12Q-23 -4 -14 -6Q-14 -14 -6 -10Q-1 -18 5 -11Q14 -15 14 -6Q24 -5 6 12Z" />
    <path d="M-2 8Q-5 1 -11 -4M0 8V-8M3 8L10 -5" fill="none" stroke="#fff0ca" strokeWidth="2.4" />
    <path d="M-5 11l-3 3h16l-3 -3Z" />
  </g>
}

function Seaside({ variant }: Version) {
  return <>
    <circle cx="35" cy="28" r="10" fill="#ffcf66" />
    <path d="M12 40Q11 33 21 34Q28 21 38 33Q48 30 49 40ZM105 28Q111 20 117 22Q123 12 133 20Q149 18 147 28Z" fill="#fffdf4" />
    <path d="M10 49Q28 44 55 45T128 43Q155 39 192 46L185 70L20 75Z" fill="#72cdd5" />
    <path d="M24 55l16 -2m111 -3l21 1m-125 7l14 -2m72 -2l7 -1" stroke="#bbe9e9" />
    <path d="M13 73Q85 73 111 62T190 62L187 81L166 85L178 87Q73 100 15 83L26 81L12 79Z" fill="#ffdfa1" />
    <path d="M11 69Q36 74 56 68T111 62T189 61" stroke="white" strokeWidth="4" />
    <path d="M20 84l10 -2m5 -4h4m108 5l17 -4m4 -11h4" stroke="#dea76f" strokeWidth="3" />
    <path d="M44 64q1 0 2 5l6 1l-4 4l2 6l-6 -3l-6 3l1 -6l-4 -4l6 -1Z" fill="#f88e78" />
    <path d="M54 24q4 -3 7 0q1 -4 5 -4" stroke="#7194b5" />
    <ellipse cx={variant ? 78 : 88} cy="85" rx="25" ry="4" fill="#ebbe83" />
    {variant ? <>
      <g transform="translate(76 49)">
        <Bunny tilt={7} sailor />
        <path d="M-14 20c-21 1 -12 -15 1 -7M13 18q16 1 13 -10q-4 -5 -13 2" fill={fur} stroke={outline} />
        <path d="M20 6l5 13" stroke="#aa6956" strokeWidth="4" />
        <path d="M20 10l3 6" stroke="#fff3bc" strokeWidth="3" />
      </g>
      <path d="M96 55Q131 56 148 28" stroke="#647493" strokeWidth="1.6" />
      <path d="M95 65q-7 0 -6 -5q3 -6 9 -2q4 6 -3 7" stroke={outline} fill={fur} />
      <g transform="translate(148 27) rotate(-19)" stroke="#c75054">
        <path d="M-15 -3L-30 -10L-28 0L-33 9L-14 5Z" fill="#ff9b71" />
        <path d="M-18 1Q-5 -16 17 -9Q29 -5 22 4Q9 19 -18 1Z" fill="#f96862" />
        <path d="M8 -8Q2 -1 8 9M-1 -6l-4 4m2 4l3 4" stroke="#ffdfb3" strokeWidth="3" />
        <circle cx="14" cy="-2" r="4" fill="white" stroke="none" />
        <circle cx="15" cy="-2" r="2" fill="#63445f" stroke="none" />
        <path d="M-31 -5q-7 7 -17 -1M-32 6q-4 4 -12 4" stroke="#ff7778" />
      </g>
      <g transform="translate(125 77) rotate(15) scale(.62)"><Shell /></g>
    </> : <>
      <g transform="translate(88 49)">
        <Bunny tilt={14} sailor happy />
        <path d="M-14 12q13 -4 11 5q-4 7 -12 2M12 16q12 6 16 -6l-9 -6" stroke={outline} fill={fur} />
      </g>
      <g transform="translate(112 43) rotate(29)"><Shell /></g>
      <path d="M106 61c-9 0 -3 -11 2 -9q8 3 3 7" stroke={outline} fill={fur} />
      <path d="M137 35l-2 -13l16 -5l2 13" stroke="#8861af" strokeWidth="3" />
      <ellipse cx="133" cy="36" rx="5" ry="3.7" fill="#8861af" />
      <ellipse cx="149" cy="32" rx="5" ry="3.7" fill="#8861af" />
      <path d="M165 39l4 -10l5 6" stroke="#f27e87" strokeWidth="2.8" />
      <ellipse cx="162" cy="39" rx="4.5" ry="3" fill="#f27e87" />
    </>}
    <path d={glint} transform="translate(28 58) scale(.7)" fill="white" />
    <path d={glint} transform="translate(147 58)" fill="white" />
  </>
}

function Sandwich() {
  return <g stroke="#b37450">
    <path d="M-13 2L1 -9L16 3L14 10H-15Z" fill="#f0ae56" />
    <path d="M-13 4H14" stroke="#75b657" strokeWidth="6" />
    <path d="M-14 1H14" stroke="#f68a47" strokeWidth="4" />
    <path d="M-15 0L0 -12L15 0Q15 3 12 3L-13 3Q-17 3 -15 0Z" fill="#fff0bf" />
    <path d="M-5 -3l2 1M5 -2h1" stroke="#e7b776" />
  </g>
}

function Lemonade() {
  return <g stroke="#af8956">
    <path d="M-7 0l2 -16l6 -2" stroke="#f1818e" strokeWidth="3" />
    <path d="M-11 -8H11L8 13H-8Z" fill="#fffce2" />
    <path d="M-9 -3Q0 0 9 -4L7 11H-7Z" fill="#ffcf46" stroke="none" />
    <path d="M-5 3h.2M2 7h.5M5 2h.2" stroke="white" strokeWidth="3" />
    <circle cx="-11" cy="-9" r="6.5" fill="#ffe46c" stroke="#e7a739" />
    <path d="M-11 -14v10m-4 -7l8 5m0 -5l-8 5" stroke="#fffbee" strokeWidth="1.5" />
  </g>
}

function Picnic({ variant }: Version) {
  return <>
    <path d="M14 55Q46 40 89 56Q151 27 193 53L187 75L156 85L55 91L12 77Z" fill="#bfdf93" />
    <path d="M97 28Q95 21 105 21Q114 7 126 18Q140 17 138 28ZM19 38Q21 32 29 33Q35 24 39 29Q47 31 46 38Z" fill={fur} />
    <Flowers />
    <path d="M44 67L157 63L177 89L148 88L155 92L27 90Z" fill="#fff6e8" />
    <path d="M44 72l117 -4M39 80l128 -4M32 87l140 -3M51 67l-13 21m28 -21l-9 21m23 -20l-5 21m20 -23v24m17 -24l3 23m14 -22l5 22m9 -25l12 24m-2 -23l14 23"
      stroke="#ff9f9d" opacity=".6" strokeWidth="4" />
    <g transform="translate(68 48)">
      <Bunny tilt={6} happy={!!variant} />
      <path d="M-13 12q11 0 8 7q-5 6 -10 -1M12 11q10 -6 12 1q1 8 -10 7" stroke={outline} fill={fur} />
    </g>
    <g transform="translate(139 43) rotate(-8)" stroke="#74a25f" fill="#a9d774">
      <path d="M-1 14q-2 7 -1 22" strokeWidth="4" />
      <path d="M-2 30q1 -12 16 -10q-1 11 -16 10ZM-3 30q-3 -14 -21 -10q7 13 21 10Z" />
      <path d={blossom} transform="scale(1.8)" stroke="#cb6578" fill="#ffa7b5" strokeWidth="1" />
      <ellipse rx="12" ry="11" fill="#ffe18c" stroke="#d3835f" />
      <g transform="scale(.72)"><Smile happy={!variant} /></g>
      <g transform="translate(16 -13) rotate(34)" stroke="#9467a4" fill="#c5a2e7" strokeWidth="1.6">
        <path d="M0 2Q-14 10 -11 -4Q-10 -9 0 -3Q11 -11 11 -3Q12 9 0 2Z" />
        <circle r="3" fill="#ecd0f1" />
      </g>
    </g>
    <path d={heart} transform="translate(99 36) rotate(-12)" fill="#fc8295" />
    {variant ? <>
      <g transform="translate(89 70) rotate(14)"><Lemonade /></g>
      <g transform="translate(114 70) rotate(-14) scale(-1 1)"><Lemonade /></g>
      <path d="M77 66q9 -3 8 4q-1 6 -10 2" fill={fur} stroke={outline} />
      <path d="M132 72q-7 -10 -14 -2q7 7 14 2Z" stroke="#74a25f" fill="#a9d774" />
      <path d="M97 49h.1M101 54h.1M105 47h.5" stroke="#fffdf1" strokeWidth="3" />
    </> : <>
      <ellipse cx="101" cy="77" rx="39" ry="9" stroke="#87a2c0" fill="#deeffd" />
      <g transform="translate(83 65) rotate(7)"><Sandwich /></g>
      <g transform="translate(118 65) rotate(-6)"><Sandwich /></g>
      <path d="M103 72Q121 81 91 80Q88 78 103 72Z" stroke="#db7750" fill="#ff9d47" />
      <path d="M108 76l6 -5m-6 6l8 -1m-8 0l7 3" stroke="#7eac57" strokeWidth="3" />
    </>}
    <path d={glint} transform="translate(31 51) scale(.8)" fill="#fffadb" />
    <path d={glint} transform="translate(175 34)" fill="#ffbd51" />
  </>
}

const scenes = { lantern: Lantern, seaside: Seaside, picnic: Picnic }
const paper = { lantern: '#796faa', seaside: '#a6dff5', picnic: '#d2f0f6' }

export function PetJourneyArt({ kind, variant }: { kind: JourneyKind } & Version) {
  const Scene = scenes[kind]
  return <svg viewBox="0 0 200 100" width="100%" style={{ display: 'block', height: 'auto' }}
    aria-hidden="true" focusable="false" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" fill="none">
    <path d="M8 27L26 21L13 19L61 12L45 11Q121 2 184 14L173 18L192 20L186 31L197 37L190 45L195 52L186 61L193 73L168 82L177 85Q101 98 26 89L35 83L8 86L14 73L4 69L9 58L3 47L16 38Z"
      fill={paper[kind]} />
    <path d="M22 28l34 -10l-6 6l38 -12M119 13l14 -3m-6 7l29 -4M167 24l16 -4m-15 10l12 -3M12 49l23 -5"
      stroke="white" strokeWidth="3.5" opacity=".25" />
    <Scene variant={variant} />
    <path d="M13 48l6 -3m8 9l4 -1M37 85l8 -2m9 6l4 -1M88 91l8 -2M155 89l10 -2m13 -12l6 -3M173 35l7 -3"
      stroke="#fffdf3" strokeWidth="2.5" opacity=".75" />
  </svg>
}
