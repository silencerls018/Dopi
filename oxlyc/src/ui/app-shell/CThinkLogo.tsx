import React from 'react'
import { cn } from '../../utils/cn'
import './cthinkLogo.css'

// Original C glyph using the regular dot-grid language of Nothing Playground's Glyph Matrix.
const PATTERN = ['0011110', '0110011', '1100000', '1100000', '1100000', '0110011', '0011110']
const COLORS = ['#d97991', '#dca365', '#c8b85c', '#79b18a', '#66b5bd', '#7e9ad6', '#b28acb', '#d97991']

export function CThinkLogo({ size = 22, className }: { size?: number; className?: string }) {
  const id = React.useId().replace(/:/g, '')
  return (
    <svg
      viewBox="0 0 28 28"
      width={size}
      height={size}
      className={cn('cthink-logo block shrink-0', className)}
      aria-hidden="true"
    >
      <defs>
        <mask id={`${id}-dots`} maskUnits="userSpaceOnUse" x="0" y="0" width="28" height="28">
          {PATTERN.flatMap((row, y) =>
            [...row].map((cell, x) =>
              cell === '1' ? (
                <circle key={`${x}-${y}`} cx={3 + x * 3.65} cy={3 + y * 3.65} r="1.35" fill="white" />
              ) : null,
            ),
          )}
        </mask>
        <linearGradient
          id={`${id}-rainbow`}
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="0"
          x2="28"
          y2="0"
          spreadMethod="repeat"
        >
          {COLORS.map((color, index) => (
            <stop key={index} offset={`${(index / (COLORS.length - 1)) * 100}%`} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <g mask={`url(#${id}-dots)`}>
        <rect className="cthink-logo__spectrum" x="-28" y="0" width="84" height="28" fill={`url(#${id}-rainbow)`} />
      </g>
    </svg>
  )
}
