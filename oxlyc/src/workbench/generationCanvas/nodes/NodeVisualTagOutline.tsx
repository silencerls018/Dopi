import React from 'react'

export function NodeVisualTagOutline({ color }: { color?: string }): React.JSX.Element | null {
  if (!color) return null
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[5] rounded-oxlyc ring-2 ring-inset"
      style={{ '--tw-ring-color': `color-mix(in srgb, ${color} 82%, transparent)` } as React.CSSProperties}
      aria-hidden="true"
    />
  )
}
