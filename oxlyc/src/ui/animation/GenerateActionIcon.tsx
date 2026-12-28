import { useId, useMemo, type CSSProperties } from 'react'
import { useWorkDotPreference } from './workDotMatrixPreference'
import { useDotHover } from './useDotHover'
import { semanticDotRest } from './semanticDotFrames'
import { generateChevronPath } from './generateChevron'
import './generateActionIcon.css'

/** Fixed by execution type. Ready buttons idle-loop; hover intensifies motion. */
export function GenerateActionIcon({ media, enabled = true, size = 22 }: {
  media: 'image' | 'video'; enabled?: boolean; size?: number
}): React.JSX.Element {
  const preference = useWorkDotPreference()
  const { ref, hovered, motionEnabled } = useDotHover(enabled && preference.enabled)
  const clipId = useId()
  const chevron = useMemo(() => generateChevronPath(preference.shape), [preference.shape])
  const dot = (x: number, y: number, key: number) => preference.shape === 'square'
    ? <rect key={key} x={x - 1} y={y - 1} width={2} height={2} />
    : <circle key={key} cx={x} cy={y} r={1.05} />
  return <svg ref={ref} className="generate-action-icon" data-media={media} data-animated={motionEnabled} data-hovered={hovered}
    viewBox={media === 'video' ? '-1 -1 27 27' : '0 0 24 24'} width={size} height={size} fill="currentColor" aria-hidden="true"
    style={{ '--generate-cycle': `${2.4 / preference.speed}s`, '--generate-fast-cycle': `${1.2 / preference.speed}s` } as CSSProperties}>
    {media === 'video' ? <>
      <defs><clipPath id={clipId}><circle cx={12.5} cy={12.5} r={12.5} /></clipPath></defs>
      <g clipPath={`url(#${clipId})`}><path className="generate-action-icon__chevron" d={chevron} /></g>
    </> : <>
      <g className="generate-action-icon__rocket">
        {semanticDotRest('rocket').map((on, index) => on && index < 42 ? dot(3 + index % 7 * 3, 3 + Math.floor(index / 7) * 3, index) : null)}
      </g>
      <g className="generate-action-icon__flame">{dot(12, 21, 0)}{dot(9, 20, 1)}{dot(15, 20, 2)}</g>
    </>}
  </svg>
}
