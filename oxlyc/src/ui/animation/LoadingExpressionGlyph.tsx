import { useState, type CSSProperties } from 'react'
import { useDotHover } from './useDotHover'
import { useWorkDotPreference } from './workDotMatrixPreference'
import './workDotMatrix.css'

// The original four designs, colors and assembly timing are the foundation.
// New expressions are appended; never replace the original loading sequence.
const expressions = [
  { name: 'smile', rows: ['0000000', '0000000', '0010100', '0000000', '0100010', '0011100', '0000000'] },
  { name: 'wink', rows: ['0000000', '0000000', '0110100', '0000000', '0100010', '0011100', '0000000'] },
  { name: 'surprise', rows: ['0000000', '0000000', '0010100', '0000000', '0011100', '0010100', '0011100'] },
  { name: 'heart', rows: ['0000000', '0110110', '1111111', '1111111', '0111110', '0011100', '0001000'] },
  { name: 'happy', rows: ['0000000', '0100010', '1010101', '0000000', '0100010', '0011100', '0000000'] },
  { name: 'calm', rows: ['0000000', '0010100', '0000000', '0000000', '0011100', '0000000', '0000000'] },
].map(({ name, rows }) => ({ name, dots: rows.flatMap((row, y) => [...row].flatMap((bit, x) => bit === '1' ? [{ x, y }] : [])) }))
const duration = expressions.length * 1600
const animationName = 'oxlyc-loading-expression-extended'
const keyframes = `@keyframes ${animationName}{
  0%{opacity:0;transform:scale(.25)}
  ${96 / duration * 100}%{opacity:1;transform:scale(1.35)}
  ${256 / duration * 100}%,${896 / duration * 100}%{opacity:1;transform:scale(1)}
  ${1088 / duration * 100}%,100%{opacity:0;transform:scale(.45)}
}`
const coordinate = (index: number) => 6.2 + index * 3.27
const grid = Array.from({ length: 49 }, (_, i) => ({ x: i % 7, y: Math.floor(i / 7) }))
  .filter(({ x, y }) => (x - 3) ** 2 + (y - 3) ** 2 <= 10.5)

export function LoadingExpressionGlyph({ size, badge, active, autoplay = false }: { size: number; badge: boolean; active: boolean; autoplay?: boolean }): React.JSX.Element {
  const preference = useWorkDotPreference()
  const { ref, animated } = useDotHover(preference.enabled && active, autoplay)
  const [order] = useState(() => [0, 1, 2, 3, ...(Math.random() < 0.5 ? [4, 5] : [5, 4])])
  const foreground = badge ? '#f5f0e8' : 'currentColor'
  return <svg ref={ref} className="semantic-dot-icon oxlyc-loading-mark__logo" data-dot-kind="loading" data-animated={animated}
    data-badge={badge} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
    {badge ? <circle cx={16} cy={16} r={15} fill="#171918" stroke="rgba(245, 240, 232, 0.16)" strokeWidth={0.8} /> : null}
    <g className="oxlyc-loading-mark__grid" fill={foreground} opacity={0.2}>
      {grid.map(({ x, y }) => <circle key={`${x}-${y}`} cx={coordinate(x)} cy={coordinate(y)} r={0.64} />)}
    </g>
    {animated ? <style>{keyframes}</style> : null}
    {order.map((expressionIndex, slot) => {
      const expression = expressions[expressionIndex]
      return <g key={expression.name} data-expression={expression.name} data-expression-index={expressionIndex}>
        {expression.dots.map(({ x, y }, dotOrder) => {
          const assemblyDelay = expression.dots.length > 1 ? dotOrder / (expression.dots.length - 1) * 420 : 0
          const style: CSSProperties = {
            // Also supplies the resting frame when reduced-motion CSS disables animation.
            opacity: expression.name === 'heart' ? 1 : 0,
            ...(animated ? {
              animationName, animationDuration: `${duration / preference.speed}ms`,
              animationDelay: `${(slot * 1600 + assemblyDelay) / preference.speed}ms`,
            } : {}),
          }
          const props = {
            className: 'oxlyc-loading-mark__emoji-dot',
            fill: expression.name === 'heart' && dotOrder % 5 === 0 ? 'var(--oxlyc-accent)' : foreground,
            style,
          }
          return preference.shape === 'square'
            ? <rect key={`${x}-${y}`} {...props} x={coordinate(x) - 1} y={coordinate(y) - 1} width={2} height={2} />
            : <circle key={`${x}-${y}`} {...props} cx={coordinate(x)} cy={coordinate(y)} r={1} />
        })}
      </g>
    })}
  </svg>
}
