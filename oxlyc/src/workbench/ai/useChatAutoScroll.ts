import React from 'react'

export function isChatNearBottom(element: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>, threshold = 96): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold
}

/**
 * Open each view at the latest message. While open, follow layout changes
 * until the reader scrolls away. A direct send can resume via scrollToBottom.
 */
export function useChatAutoScroll(options: {
  scrollRef: React.RefObject<HTMLElement | null>
  contextKey: string
  disabled?: boolean
}): { showScrollToBottom: boolean; scrollToBottom: () => void } {
  const { scrollRef, contextKey, disabled = false } = options
  // null means the reader has paused following.
  const followTop = React.useRef<number | null>(null)
  const [showScrollToBottom, setShowScrollToBottom] = React.useState(false)
  const scrollToBottom = React.useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    element.scrollTop = element.scrollHeight
    followTop.current = element.scrollTop
    setShowScrollToBottom(false)
  }, [scrollRef])

  React.useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || disabled) return
    // Collapsing removes the list but keeps this hook alive. Position the
    // replacement before paint, without sampling its initial scrollTop of 0.
    scrollToBottom()
    const handleScroll = () => {
      // Our own scroll event can arrive after the next streaming update.
      if (element.scrollTop === followTop.current) return
      const follow = isChatNearBottom(element)
      followTop.current = follow ? element.scrollTop : null
      setShowScrollToBottom(!follow)
    }
    element.addEventListener('scroll', handleScroll, { passive: true })
    const followLayout = () => {
      if (followTop.current !== null || isChatNearBottom(element, 1)) scrollToBottom()
    }
    // The composer and connection notices also change the space left for messages.
    const resize = new ResizeObserver(followLayout)
    resize.observe(element)
    for (const child of Array.from(element.children)) resize.observe(child)
    // Status cards can mount without a message count change. Watch only direct
    // rows, leaving streamed text, images and wrapping to ResizeObserver.
    const rows = new MutationObserver(changes => {
      for (const change of changes) {
        change.removedNodes.forEach(node => { if (node instanceof Element) resize.unobserve(node) })
        change.addedNodes.forEach(node => { if (node instanceof Element) resize.observe(node) })
      }
      followLayout()
    })
    rows.observe(element, { childList: true })
    return () => {
      element.removeEventListener('scroll', handleScroll)
      rows.disconnect()
      resize.disconnect()
    }
  }, [contextKey, disabled, scrollRef, scrollToBottom])

  return { showScrollToBottom, scrollToBottom }
}
