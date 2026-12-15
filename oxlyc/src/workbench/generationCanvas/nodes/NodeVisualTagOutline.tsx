import React from 'react'

export function NodeVisualTagOutline({ color }: { color?: string }): JSX.Element | null {
  if (!color) return null
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[5] rounded-oxlyc ring-[3px] ring-inset"
      style={{ '--tw-ring-color': color } as React.CSSProperties}
      aria-hidden="true"
    />
  )
}
