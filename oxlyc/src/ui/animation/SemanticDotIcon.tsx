import { useMemo, type CSSProperties } from 'react'
import { LoadingExpressionGlyph } from './LoadingExpressionGlyph'
import { useWorkDotPreference } from './workDotMatrixPreference'
import { useDotHover } from './useDotHover'
import { semanticDotFrames, semanticDotKeyframes, semanticDotRest, type SemanticDotKind } from './semanticDotFrames'
import './workDotMatrix.css'

export function SemanticDotIcon({ kind, size = 20, badge = false, active = true, autoplay = false }: {
  kind: SemanticDotKind
  size?: number
  badge?: boolean
  active?: boolean
  /** Ongoing status feedback runs without hovering; ordinary actions opt out. */
  autoplay?: boolean
}): React.JSX.Element {
  if (kind === 'loading') return <LoadingExpressionGlyph size={size} badge={badge} active={active} autoplay={autoplay} />
  return <ActionDotIcon kind={kind} size={size} badge={badge} active={active} autoplay={autoplay} />
}

function ActionDotIcon({ kind, size, badge, active, autoplay }: {
  kind: Exclude<SemanticDotKind, 'loading'>; size: number; badge: boolean; active: boolean; autoplay: boolean
}): React.JSX.Element {
  const preference = useWorkDotPreference()
  const { ref, animated } = useDotHover(preference.enabled && active, autoplay)
  const { sequences, css } = useMemo(() => semanticDotKeyframes(semanticDotFrames(kind)), [kind])
  const rest = semanticDotRest(kind)
  return <svg ref={ref} className="semantic-dot-icon" data-dot-kind={kind} data-animated={animated}
    data-badge={badge} viewBox={badge ? '-4 -4 32 32' : '0 0 24 24'} width={size} height={size} fill="currentColor" aria-hidden="true">
    {badge ? <circle cx={12} cy={12} r={15} fill="var(--oxlyc-paper)" stroke="var(--oxlyc-ink-20)" strokeWidth={0.6} /> : null}
    {animated ? <style>{css}</style> : null}
    {sequences.map((sequence, index) => {
      if (!sequence.includes('1') && !rest[index]) return null
      const x = 3 + index % 7 * 3, y = 3 + Math.floor(index / 7) * 3
      const style: CSSProperties = {
        opacity: rest[index] ? 1 : 0,
        ...(animated && sequence.includes('0') && sequence.includes('1') ? {
          animationName: `semantic-dot-${sequence}`,
          animationDuration: `${(kind === 'done' ? 1.2 : 1.6) / preference.speed}s`,
          animationIterationCount: kind === 'done' ? 1 : 'infinite',
        } : animated ? { opacity: sequence[0] === '1' ? 1 : 0 } : {}),
      }
      return preference.shape === 'square'
        ? <rect className="semantic-dot-icon__pixel" key={index} x={x - 1} y={y - 1} width={2} height={2} style={style} />
        : <circle className="semantic-dot-icon__pixel" key={index} cx={x} cy={y} r={1.05} style={style} />
    })}
  </svg>
}
