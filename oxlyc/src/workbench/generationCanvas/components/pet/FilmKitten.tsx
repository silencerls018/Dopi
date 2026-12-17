import kittenSheet from '../../../../assets/canvas-pet/film-kitten.webp'

// Optical bounds of the four photographs, including paw and whisker tips.
// A shared image keeps the kitten loaded between takeoff and landing.
const cells = {
  rest: [16, 42, 748, 494],
  startled: [883, 6, 588, 504],
  jump: [10, 540, 751, 434],
  cuddle: [866, 535, 606, 450],
} as const

export function FilmKitten({ pose }: { pose: keyof typeof cells }) {
  const [x, y, width, height] = cells[pose]
  const resting = pose === 'rest'
  // Two overlapping joints in sheet coordinates keep the tail attached
  // while the paws stay planted. All three pieces share the same bitmap.
  const slice = (left: number, right: number) => <svg x={left} width={right - left} height={height} overflow="hidden">
    <image href={kittenSheet} x={-x - left} y={-y} width={1536} height={1024} />
  </svg>
  return <svg viewBox={`0 0 ${width} ${height}`} data-film-kitten={pose} aria-hidden="true" focusable="false"
    style={{ display: 'block', width: '100%', height: '100%', overflow: 'hidden', pointerEvents: 'none' }}>
    {resting && <>
      <ellipse cx="319" cy="416" rx="260" ry="21" fill="#221932" opacity=".28" />
      <g className="film-kitten-tail">
        <g className="film-kitten-tip">{slice(616, width)}</g>
        {slice(525, 640)}
      </g>
    </>}
    {slice(0, resting ? 546 : width)}
  </svg>
}
