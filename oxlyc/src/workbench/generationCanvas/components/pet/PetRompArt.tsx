import React from 'react'
import './petRompArt.css'

export type RompEffect = 'ruffle' | 'blast' | 'mud' | 'scrub' | 'snuggle' | 'fume' | 'flash' | 'print' | 'petals'
type Props = { effect: RompEffect; animal: 'cat' | 'dog' }

// The wide outer locks sit behind the actual drawing. Only loose strands
// overlap the bangs, so the original lashes and hair clip stay visible.
function Flyaways({ wild }: { wild: boolean }) {
  const tint = React.useId()
  return <svg className="pet-romp-hair" aria-hidden="true" focusable="false" viewBox="0 0 98 98">
    <defs>
      <linearGradient id={tint} x1="0" y1=".8" x2="1" y2=".2">
        <stop stopColor="#947783" />
        <stop offset=".26" stopColor="#634f55" />
        <stop offset=".53" stopColor="#80625f" />
        <stop offset=".8" stopColor="#a7867b" />
        <stop offset="1" stopColor="#f5d6b9" />
      </linearGradient>
    </defs>
    <g className="pet-romp-flyaways" strokeLinecap="round" strokeLinejoin="round">
      <g fill={`url(#${tint})`} stroke="#513942" strokeWidth=".56">
        {wild && <path d="M27 55Q12 47 4 55Q5 48 13 46Q4 46 0 39Q9 42 16 36Q3 34 7 22Q8 29 17 27Q6 19 12 9Q13 16 22 18Q15 11 21 2Q20 11 32 10Q29 3 23-4Q36-5 42 6Q39-6 49-13Q44-2 52 4Q54-8 69-9Q61-5 62 5Q74-4 85 2Q74 4 73 13Q85 6 93 16Q81 12 80 25Q91 20 96 26Q84 25 83 33Q91 31 99 39Q85 35 83 42Q95 42 95 54Q90 46 75 53L75 64L23 65Z" />}
        <path d="M28 34C21 24 9 32 14 20C12 30 22 24 29 29L40 16Q25 9 30-2Q32 7 45 7C44-4 55-8 58-3Q49-4 53 7C57 1 65 1 69 4Q62 4 60 12L71 24C78 24 76 9 86 14Q80 12 79 21Q78 29 67 31L61 27Z" />
      </g>
      <g fill="none" strokeWidth=".72">
        {wild && <>
          <path fill="#44313d" opacity=".45" d="M28 52Q14 44 5 53Q10 46 17 45L9 42Q22 45 22 39Q12 40 5 34Q22 37 25 29M37 15Q25 18 20 6Q23 13 31 12L34 6M70 24Q78 14 87 14Q80 15 79 23L73 33Q85 26 89 27Q81 27 83 33L75 42Q88 40 94 46Q76 41 72 56Z" />
          <path stroke="#eac7b7" strokeWidth=".42" d="M26 53C13 44 12 55 5 58M23 36Q13 39 4 31M23 31Q10 15 14 8M36 16Q11 11 25 0M40 10Q29-5 23-2M57 2Q59-11 73-7M71 10C80 1 78 16 89 6M72 37Q88 19 98 26M80 44Q96 36 98 53" />
          <path stroke="#cfae9e" d="M25 48Q14 43 9 49M24 41Q15 46 6 43M24 31Q13 26 11 17M35 18Q22 12 21 7M44 11Q36 1 29-2M47 8Q41 0 46-8M51 12Q54 0 62-6M64 13Q70 4 78 2M76 31Q80 17 86 15M80 40Q84 33 90 36M77 51Q84 43 91 48" />
          <path stroke="#f4d9c2" d="M15 22l3 2M28 1l4 2M57 2l3-4M81 19l3-3M81 36l4-2" />
          <path stroke="#826868" d="M22 54C9 49 9 63 2 58M34 10C28 1 12 7 19-6M72 9C80-7 95 7 86 8M74 37C97 50 99 34 94 32" />
        </>}
        <path stroke="#ad8b80" d="M31 34C26 23 11 31 14 19M41 11C31 7 31 5 34-2M48 9C42-6 63-11 58-1M68 20C80 23 71 5 84 9" />
        <path stroke="#f2d6bd" d="M45 9Q40 5 36 5M48 4Q48-1 51-2M56 9Q60 4 64 4M75 24Q78 21 79 16" />
      </g>
    </g>
  </svg>
}

function Smudges({ animal }: Pick<Props, 'animal'>) {
  return <g className="pet-romp-smudges" fill="#884c34">
    <g className="pet-romp-paw">
      <path opacity=".42" d="M32 44l4-1-1 1 8 1-1 2-4 .1-4-1Z" />
      <g transform="translate(38 45.3) rotate(17)" opacity=".86">
        <path d={animal === 'cat' ? 'M-2 .4Q0-2.5 2 .4Q4 3.8 0 2.6Q-4 3.8-2 .4' : 'M-2.6 1.1Q0-2.9 2.6 1.1Q4.2 3 0 2.9Q-4 3-2.6 1.1'} />
        <ellipse cx="-3.3" cy="-.8" rx=".89" ry="1.1" />
        <ellipse cx="-1.3" cy="-2.3" rx=".94" ry="1.22" />
        <ellipse cx="1.18" cy="-2.3" rx=".92" ry="1.14" />
        <ellipse cx="3.25" cy="-.79" rx=".89" ry="1.15" />
      </g>
      <circle cx="42.7" cy="47.6" r=".65" />
      <circle cx="34" cy="46.6" r=".41" />
    </g>
    <g className="pet-romp-mud">
      <path fill="#b6754d" opacity=".65" d="M54 45q6-4 10-4.5l-3 1.8 3 .2-7 3-1-.6-3 1Z" />
      <path fill="#623531" opacity=".6" d="M55.5 43.7l6-2.4-3.3 2.3-2 .8Z" />
      <circle cx="61" cy="45.3" r="1" />
      <circle cx="63" cy="44" r=".5" />
      <circle cx="54" cy="42" r=".49" />
      <path d="M46.3 41.2q1.9-1.1 3.8-.4l-.6 1.3-2.6.3Z" opacity=".72" />
    </g>
  </g>
}

function Hanky() {
  const cloth = React.useId()
  return <g className="pet-romp-hanky" strokeLinejoin="round">
    <defs>
      <linearGradient id={cloth} x1="0" x2=".4" y1="0" y2="1">
        <stop stopColor="#fffef9" /><stop offset=".6" stopColor="#f1eeff" /><stop offset="1" stopColor="#bdaede" />
      </linearGradient>
    </defs>
    <path d="M37 44Q40 40 45 42Q51 44 57 41Q60 40 63 43L65 51Q60 50 56 54L46 53Q42 50 35 52Z"
      fill={`url(#${cloth})`} stroke="#9b82b2" strokeWidth=".65" />
    <path d="M37 50Q43 49 47 51L55 52Q59 49 63 49" fill="none" stroke="#b298da" strokeDasharray="1 .9" strokeWidth=".75" />
    <path d="M41 49l2-5v6m14-1 2-5v4" fill="#d6c6ef" />
    <path fill="#f88ca6" d="M51 49C43 44 50 43 51 45C53 42 58 45 51 49Z" />
  </g>
}

function Steam() {
  return <>
    <path className="pet-romp-steam" fill="#fffaf4" stroke="#c9a5af" strokeWidth=".82"
      d="M20 31Q12 28 12 24C5 29 2 21 5 19C2 14 10 11 12 14C18 8 23 18 17 21Q16 26 20 31" />
    <g className="pet-romp-temper" fill="none" strokeLinecap="round">
      {['#fff7e9', '#f44c62'].map((color, i) => <path key={color} stroke={color} strokeWidth={i ? 2.6 : 4.3}
        d="M70 8Q76 10 77 4M80 5Q78 11 84 12M83 15Q77 13 76 19M73 18Q75 12 69 11" />)}
    </g>
  </>
}

function Hearts() {
  return <>
    {[[79, 23, 1, 12], [18, 37, .69, -14], [67, 11, .53, -11]].map(([x, y, scale, angle], index) =>
      <g key={x} transform={`translate(${x} ${y}) rotate(${angle}) scale(${scale})`}>
        <g className={`pet-romp-love pet-romp-love-${index}`}>
          <path fill={index === 1 ? '#f4a0c4' : '#f5768e'} stroke="#fff3f2" strokeWidth="1.15"
            d="M0 6C-13-1-5-10 0-4C6-10 12-1 0 6Z" />
          <path stroke="#fff" strokeWidth="1.2" strokeLinecap="round" d="M-4-.6Q-4-3-2.4-3" fill="none" />
        </g>
      </g>)}
  </>
}

export function PetRompArt({ effect, animal }: Props) {
  const hair = effect === 'ruffle' || effect === 'blast'
  const dirty = effect === 'mud' || effect === 'blast' || effect === 'scrub'
  return <>
    {hair && <Flyaways wild={effect === 'blast'} />}
    <svg key={effect} className="pet-romp-face" data-romp-effect={effect} aria-hidden="true" focusable="false" viewBox="0 0 98 98">
      {hair && <g className="pet-romp-fringe" stroke="#674746" strokeWidth=".4" fill="#996f63">
        <path d="M44 6C25-6 26 24 18 14C29 21 27-8 44 6M50 5C64-6 73 21 81 8C76 24 64 0 50 5" />
        <path d="M49 6C59-4 39-3 40-12C43-5 63-4 49 6" />
        <path fill="none" stroke="#efcfaf" d="M35 4Q32 6 31 8M60 4q4 1 6 4M49-4l3 2" />
      </g>}
      {dirty && <Smudges animal={animal} />}
      {effect === 'scrub' && <Hanky />}
      {effect === 'fume' && <Steam />}
      {effect === 'snuggle' && <Hearts />}
      {effect === 'petals' && [0, 1, 2, 3, 4].map(i => <g key={i} transform={`translate(52 52) rotate(${i * 20 - 54})`}>
        <path className="pet-romp-petal" style={{ animationDelay: i % 2 ? '80ms' : '0ms' }}
          fill={i % 2 ? '#ffd797' : '#ff9cbc'} stroke="#fff8ea" strokeWidth=".8" d="M0 0Q-6-6 1-6Q9-4 0 0" />
      </g>)}
      {effect === 'flash' && <path fill="#fffbea" stroke="#ffd698" strokeWidth=".65"
        d="M44 24Q45 42 60 43Q46 44 44 60Q42 44 28 43Q43 42 44 24" />}
      {effect === 'print' && <g transform="translate(70 49.2) rotate(14)">
        <rect x="-6" y="-6" width="12" height="12" rx=".6" fill="#eedafa" />
        <path fill="#9b6489" d="M0-1C2-1 6 4 3 4Q0 3-3 4C-6 4-2-1 0-1" />
        {[-3.8, -1.4, 1.4, 3.8].map(x => <ellipse key={x} fill="#9b6489" cx={x} cy={Math.abs(x) - 5} rx="1" ry="1.4" />)}
      </g>}
    </svg>
  </>
}
