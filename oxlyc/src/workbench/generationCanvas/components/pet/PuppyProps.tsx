import { leashLinks } from './puppyGames'
import type { PuppyPose } from './PuppySprite'

// The gold clasp and every link are clickable. The transparent hit stroke
// follows the chain, leaving the puppy's body and the flower bed independent.
export function PuppyPost({ tied, pose, toward, stake }: { tied: boolean; pose: PuppyPose; toward: boolean; stake: number }) {
  const startY = pose === 'jump' ? -27 : pose === 'sleep' || pose === 'lie' || pose === 'eat' || pose === 'sniff' ? -10 : -22
  const startX = (toward ? 11 : -6) + 55 - stake
  return <svg width="32" height="40" viewBox="40 -37 32 40" overflow="visible" aria-hidden="true">
    <ellipse cx="55" cy="0" rx="13" ry="2.8" fill="#291f3429" />
    <g stroke="#53384b" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
      <path fill="#ad7157" d="M50 -2V-26H61V-2Q55 1 50 -2Z" />
      <path d="M53 -18V-5" stroke="#f2bd86" />
      <path d="M44 0Q39 -11 50 -3Q50 -11 54 0M59 0Q66 -13 65 -4Q75 -9 68 0" fill="#83c996" stroke="#40705a" />
      <path d="M47 -28Q55 -33 64 -28V-24Q55 -20 47 -24Z" fill="#ffca91" />
      <path d="M49 -27Q55 -29 61 -27" stroke="#fff1bf" />
    </g>
    {tied && <>
      <path d={`M${startX} ${startY} Q${(startX + 56) / 2} ${(startY - 17) / 2 + 18} 56 -17`}
        fill="none" stroke="transparent" strokeWidth="14" pointerEvents="stroke" />
      {leashLinks(startY, startX).map((link, i) =>
        <g key={i} transform={`translate(${link.x},${link.y}) rotate(${link.angle})`} pointerEvents="none">
          <ellipse rx="4.4" ry={i % 2 ? 1 : 2.35} stroke="#42374f" strokeWidth="3.2" fill="none" />
          <ellipse rx="4.4" ry={i % 2 ? 1 : 2.35} stroke={i % 2 ? '#afaac0' : '#fff5cf'} strokeWidth="1.55" fill="none" />
        </g>)}
    </>}
    <g className="puppy-lock" stroke="#5a3540" strokeWidth="1.7" strokeLinecap="round">
      <path d={tied ? 'M51 -19V-23a4.5 4.5 0 1 1 9 0v4' : 'M51 -19V-23a5 5 0 0 0-10 0v1'}
        strokeWidth="4.5" fill="none" />
      <path d={tied ? 'M51 -19V-23a4.5 4.5 0 1 1 9 0v4' : 'M51 -19V-23a5 5 0 0 0-10 0v1'}
        stroke="#fff1c9" strokeWidth="1.8" fill="none" />
      <rect x="47" y="-20" width="17" height="14" rx="4.3" fill={tied ? '#ffbd57' : '#96dfbd'} />
      <path d="M50 -17H60" stroke="#fff3c3" />
      <circle cx="55.5" cy="-13.5" r="1.4" fill="#523644" />
      <path d="M55.5 -13V-10" strokeWidth="2.3" />
    </g>
  </svg>
}

// Taller partners need a footstool. Keep the real button on Xiaobai and
// paint the cushions in the free strip between his paws and her knees.
export function PuppyCushions({ rise }: { rise: number }) {
  const fabrics = ['#bca5ec', '#ffc4cc', '#ffe1a7', '#a7e3db']
  const count = Math.min(fabrics.length, Math.max(1, Math.round(rise / 25)))
  const step = rise / count
  return <svg className="puppy-cushions" width="82" height={rise + 12} aria-hidden="true">
    <ellipse cx="41" cy={rise + 6} rx="37" ry="5" fill="#21182f" opacity=".24" />
    {Array.from({ length: count }, (_, i) =>
      <g key={i} transform={`translate(${i % 2 ? 5 : 1} ${rise - step * (i + 1)}) scale(1 ${(step + 6) / 30})`}>
        <path d="M5 15Q-1 4 5 3Q15 5 23 3Q39 0 59 4Q66 6 73 3Q77 4 72 15Q78 28 71 28C53 24 38 33 16 27Q10 26 5 28Q0 28 5 15Z"
          fill={fabrics[i]} stroke="#553b53" strokeWidth="2" strokeLinejoin="round" />
        <path d="M6 16Q31 23 71 16L72 24Q42 29 5 24Z" fill="#673c74" opacity=".18" />
        <path d="M6 15Q32 22 71 15" stroke="#fff8ea" strokeWidth="1.5" strokeDasharray="3 2" fill="none" />
        <path d="M12 10L26 8" stroke="#fff" opacity=".67" strokeWidth="2.6" strokeLinecap="round" />
      </g>)}
  </svg>
}

function Bowl() {
  return <svg className="puppy-bowl" viewBox="0 0 36 23" aria-hidden="true">
    <ellipse fill="#33131e30" cx="18" cy="19" rx="18" ry="3" />
    <g stroke="#553237" strokeWidth="1.6">
      <path fill="#ab6941" d="M4 10Q2 5 7 6Q8 1 13 4Q17 -1 21 4Q26 1 28 6Q34 3 33 11Z" />
      <path fill="#ffa769" d="M8 8Q11 3 16 8Q19 5 23 8M24 4L23 6" />
      <path fill="#f57963" d="M3 9Q17 12 33 9L35 18Q18 22 1 18Z" />
      <path d="M6 13L5 16" strokeLinecap="round" stroke="#ffdbc0" />
    </g>
    <path fill="#fff1c9" d="M15 13Q11 10 12 14Q10 18 15 16H21Q26 18 24 14Q25 10 21 13Z" />
  </svg>
}

export function PuppyEffect({ pose }: { pose: PuppyPose }) {
  switch (pose) {
    case 'eat': return <Bowl />
    case 'pat': case 'lick': return <span className="puppy-love"><i>♥</i><i>♥</i><i>♥</i></span>
    case 'sleep': return <span className="puppy-dream">z<i>z</i></span>
    case 'run': case 'fetch': return <span className="puppy-speed"><i /><i /><i /></span>
    case 'mark': return <svg className="puppy-mark" viewBox="0 0 42 34">
      <path d="M1 19Q18 -2 31 22" fill="none" stroke="#ffc54a" strokeWidth="2.6" strokeDasharray="4 6" strokeLinecap="round" />
      <path d="M34 20l4 -4M30 23l-5 -2M35 24l4 1" stroke="#ffe99b" strokeWidth="2.2" strokeLinecap="round" />
      <ellipse cx="30" cy="28" rx="9" ry="2.2" fill="#f9c250" opacity=".68" />
    </svg>
    case 'bite': return <svg className="puppy-chomp" viewBox="0 0 34 40">
      <path d="M14 10L8 3M9 16L2 14M10 28L3 33" strokeWidth="3" stroke="#ffcc6e" strokeLinecap="round" />
      <path d="M17 11Q6 13 16 19Q6 23 17 27" fill="none" stroke="#fff6e2" strokeWidth="2.5" />
      <path d="M12 32l6 1 -3 5Z M22 28l3 4 -6 1Z" fill="#db9572" />
    </svg>
    default: return null
  }
}
