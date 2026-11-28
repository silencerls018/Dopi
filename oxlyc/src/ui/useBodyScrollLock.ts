import React from 'react'

export function useBodyScrollLock(): void {
  React.useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const { body } = document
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
  }, [])
}
