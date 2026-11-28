import { useMemo, type CSSProperties } from 'react'
import { useDotHover } from './useDotHover'
import { useWorkDotPreference } from './workDotMatrixPreference'
import { workDotFrames, workDotKeyframes, workDotSequences, type WorkDotPreference } from './workDotMatrixModel'
import './workDotMatrix.css'

export function WorkDotMatrix({ active = true, size = 20, preview, autoplay = false }: {
  active?: boolean
  /** Role status indicators run without pointer input; ordinary previews remain hover-driven. */
  autoplay?: boolean
  size?: number
  preview?: Partial<WorkDotPreference>
}): JSX.Element {
  const preference = useWorkDotPreference()
  const options = { ...preference, ...preview }
  const style = options.style === 'custom' ? options.customMotion : options.style
  const mask = options.style === 'custom' ? options.customPattern : '1'.repeat(25)
  const sequences = useMemo(() => workDotSequences(workDotFrames(style, mask)), [style, mask])
  const keyframes = useMemo(() => workDotKeyframes(sequences), [sequences])
  const { ref, animated } = useDotHover(active && options.enabled, autoplay)
  return <svg ref={ref} className="work-dot-matrix" data-animated={animated} viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
    {animated ? <style>{keyframes}</style> : null}
    {sequences.map((sequence, index) => {
      const x = 4 + (index % 5) * 4, y = 4 + Math.floor(index / 5) * 4
      const dotStyle: CSSProperties = {
        opacity: sequence[0] === '1' ? 1 : 0.12,
        ...(animated ? { animationName: `crew-dot-${sequence}`, animationDuration: `${1.6 / options.speed}s` } : {}),
      }
      if (mask[index] !== '1') return null
      return options.shape === 'square'
        ? <rect key={index} x={x - 1.35} y={y - 1.35} width={2.7} height={2.7} style={dotStyle} />
        : <circle key={index} cx={x} cy={y} r={1.45} style={dotStyle} />
    })}
  </svg>
}
