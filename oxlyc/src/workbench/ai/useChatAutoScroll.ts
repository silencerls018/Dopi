import React from 'react'

type ScrollMessage = {
  id: string
  role: string
  content?: string
  status?: string
}

export function isChatNearBottom(element: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>, threshold = 96): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold
}

/**
 * Follow streaming/new chat content while the reader is already near the
 * bottom. Manual upward scrolling pauses following. A context switch, an
 * initially hydrated thread, or a newly submitted user message always lands
 * at the newest message.
 */
export function useChatAutoScroll(options: {
  scrollRef: React.RefObject<HTMLElement>
  messages: ScrollMessage[]
  contextKey: string
  activityKey?: string | number
  disabled?: boolean
}): { showScrollToBottom: boolean; scrollToBottom: () => void } {
  const { scrollRef, messages, contextKey, activityKey = '', disabled = false } = options
  const followRef = React.useRef(true)
  const previousCountRef = React.useRef(0)
  const previousContextRef = React.useRef(contextKey)
  const [showScrollToBottom, setShowScrollToBottom] = React.useState(false)
  const scrollToBottom = React.useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    followRef.current = true
    element.scrollTop = element.scrollHeight
    setShowScrollToBottom(false)
  }, [scrollRef])

  React.useEffect(() => {
    const element = scrollRef.current
    if (!element || disabled) return
    const handleScroll = () => {
      followRef.current = isChatNearBottom(element)
      setShowScrollToBottom(!followRef.current)
    }
    element.addEventListener('scroll', handleScroll, { passive: true })
    handleScroll()
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (followRef.current) element.scrollTop = element.scrollHeight
    })
    for (const child of Array.from(element.children)) resizeObserver?.observe(child)
    return () => {
      element.removeEventListener('scroll', handleScroll)
      resizeObserver?.disconnect()
    }
  }, [contextKey, disabled, messages.length, scrollRef])

  React.useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || disabled) return
    const contextChanged = previousContextRef.current !== contextKey
    const countIncreased = messages.length > previousCountRef.current
    const lastMessage = messages[messages.length - 1]
    const userSubmitted = countIncreased && lastMessage?.role === 'user'
    const initialHydration = previousCountRef.current === 0 && messages.length > 0
    const shouldFollow = followRef.current || contextChanged || userSubmitted || initialHydration
    previousContextRef.current = contextKey
    previousCountRef.current = messages.length
    if (!shouldFollow) return

    followRef.current = true
    setShowScrollToBottom(false)
    // The second frame catches markdown/images/cards whose height settles one
    // layout pass after a role or conversation switch.
    let secondFrame = 0
    const frame = window.requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight
      secondFrame = window.requestAnimationFrame(() => {
        element.scrollTop = element.scrollHeight
      })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      if (secondFrame) window.cancelAnimationFrame(secondFrame)
    }
  }, [activityKey, contextKey, disabled, messages, scrollRef])
  return { showScrollToBottom, scrollToBottom }
}
