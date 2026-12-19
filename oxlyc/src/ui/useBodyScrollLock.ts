import React from 'react'

export function useBodyScrollLock(active = true): void {
  React.useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined
    const { body } = document
    if (window.getComputedStyle(body).overflow === 'clip') return
    const previous = {
      overflow: body.style.overflow,
      overscrollBehavior: body.style.overscrollBehavior,
    }
    body.style.overflow = 'hidden'
    body.style.overscrollBehavior = 'none'
    return () => {
      body.style.overflow = previous.overflow
      body.style.overscrollBehavior = previous.overscrollBehavior
    }
  }, [active])
}
