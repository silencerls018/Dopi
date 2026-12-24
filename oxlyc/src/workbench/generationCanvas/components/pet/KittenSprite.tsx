import { useId } from 'react'
import kittenSheet from '../../../../assets/canvas-pet/film-kitten.webp'

// Optical bounds of the four photographs, including paw and whisker tips.
// A shared image keeps the kitten loaded between takeoff and landing.
const cells = {
  rest: [16, 42, 748, 494],
  startled: [883, 6, 588, 504],
  jump: [10, 540, 751, 434],
  cuddle: [866, 535, 606, 450],
} as const

export function KittenSprite({ pose }: { pose: keyof typeof cells }) {
  const id = useId()
  const [x, y, width, height] = cells[pose]
  const resting = pose === 'rest'
  // Leave the shoulder under the moving cutout. The holes only cover
  // the tips of the paws, so bending a wrist never exposes a straight seam.
  const paws = resting ? [
    { tip: 'M32 420Q90 393 140 419V493H32Z', joint: 'M30 401Q75 357 140 396V493H30Z' },
    { tip: 'M146 419Q197 406 246 427V492H146Z', joint: 'M146 396Q196 368 260 408L246 440V492H146Z' },
  ] : pose === 'startled' ? [
    { tip: 'M19 247H94Q128 284 101 342H19Z', joint: 'M21 245H103Q145 253 139 302Q137 342 102 344H21Z' },
  ] : pose === 'jump' ? [
    { tip: 'M46 267L112 246Q163 230 188 284L160 349H46Z', joint: 'M45 267L134 236Q176 209 231 243L192 308L160 349H45Z' },
  ] : []
  const part = resting ? 'kitten-paw' : pose === 'jump' ? 'kitten-free-paw' : 'kitten-foreleg'
  // Two overlapping joints in sheet coordinates keep the tail attached
  // while the paws stay planted. All three pieces share the same bitmap.
  const slice = (left: number, right: number) => <svg x={left} width={right - left} height={height} overflow="hidden">
    <image href={kittenSheet} x={-x - left} y={-y} width={1536} height={1024} />
  </svg>
  return <svg viewBox={`0 0 ${width} ${height}`} data-kitten-sprite={pose} aria-hidden="true" focusable="false"
    style={{ display: 'block', width: '100%', height: '100%', overflow: 'hidden', pointerEvents: 'none' }}>
    {resting && <>
      <ellipse cx="319" cy="416" rx="260" ry="21" fill="#221932" opacity=".28" />
      <g className="kitten-sprite-tail">
        <g className="kitten-sprite-tip">{slice(616, width)}</g>
        {slice(525, 640)}
      </g>
    </>}
    {paws.length ? <>
      <defs>
        <clipPath id={id}><path clipRule="evenodd" d={`M0 0H${width}V${height}H0Z` + paws.map(p => p.tip).join('')} /></clipPath>
        {paws.map((paw, i) => <clipPath key={i} id={id + i}><path d={paw.joint} /></clipPath>)}
      </defs>
      <g clipPath={`url(#${id})`}>{slice(0, resting ? 546 : width)}</g>
      {paws.map((_, i) => <g key={i} className={part}
        clipPath={`url(#${id + i})`}>{slice(0, 265)}</g>)}
    </> : slice(0, width)}
  </svg>
}
