import { useId, useInsertionEffect, useMemo, type CSSProperties } from 'react'
import { useDotHover } from './useDotHover'
import { useWorkDotPreference } from './workDotMatrixPreference'
import { DEFAULT_WORK_DOTS, hasWorkPattern, WORK_DOT_POSTER_FRAMES, workDotFrames, workDotKeyframes, workDotSequences, type WorkDotPreference } from './workDotMatrixModel'
import './workDotMatrix.css'

export function WorkDotMatrix({ active = true, size = 20, preview, autoplay = false }: {
  active?: boolean
  /** Role status indicators run without pointer input; ordinary previews remain hover-driven. */
  autoplay?: boolean
  size?: number
  preview?: Partial<WorkDotPreference>
}): React.JSX.Element {
  const preference = useWorkDotPreference()
  const gradient = useId()
  const options = { ...preference, ...preview }
  const pattern = preview || hasWorkPattern(options) ? options.style : DEFAULT_WORK_DOTS.style
  const style = pattern === 'custom' ? options.customMotion : pattern
  const mask = pattern === 'custom' ? options.customPattern : undefined
  const sequences = useMemo(() => workDotSequences(workDotFrames(style)), [style])
  const { ref, animated } = useDotHover(active && options.enabled, autoplay)
  const still = WORK_DOT_POSTER_FRAMES[style] ?? 0
  // A batch of nodes shares the same animation. Custom masks only omit cells,
  // so the number of stylesheets stays bounded by the built-in motions.
  useInsertionEffect(() => {
    const id = `work-dot-keyframes-${style}`
    if (!animated || document.getElementById(id)) return
    const sheet = document.createElement('style')
    sheet.id = id
    sheet.textContent = workDotKeyframes(sequences)
    document.head.appendChild(sheet)
  }, [animated, sequences, style])
  return <svg ref={ref} className="work-dot-matrix" data-pattern={pattern} data-animated={animated} viewBox="0 0 24 24" width={size} height={size} fill={`url(#${gradient}) currentColor`} aria-hidden="true">
    <defs>
      <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="4" y1="4" x2="20" y2="20">
        <stop stopColor="var(--dots-start, currentColor)" />
        <stop offset="1" stopColor="var(--dots-end, currentColor)" />
      </linearGradient>
    </defs>
    {sequences.map((sequence, index) => {
      if (mask && mask[index] !== '1') return null
      const x = 4 + (index % 5) * 4, y = 4 + Math.floor(index / 5) * 4
      const changes = sequence.includes('0') && sequence.includes('1')
      const dotStyle: CSSProperties = {
        opacity: mask || sequence[still] === '1' ? 1 : 0.12,
        ...(animated && changes ? { animationName: `crew-dot-${sequence}`, animationDuration: `${1.6 / options.speed}s` } : {}),
      }
      return options.shape === 'square'
        ? <rect key={index} x={x - 1.35} y={y - 1.35} width={2.7} height={2.7} style={dotStyle} />
        : <circle key={index} cx={x} cy={y} r={1.45} style={dotStyle} />
    })}
  </svg>
}
