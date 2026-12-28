import React from 'react'
import { cn } from '../../../utils/cn'

type AutoGrowTextareaProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'style'> & {
  /** 自增高上限（px），超过后内部滚动。默认 160。 */
  maxHeight?: number
}

// 随内容自增高的 textarea：min-h 由 className 决定（如 min-h-14=56），到 maxHeight 封顶后内部滚动。
export function AutoGrowTextarea({ maxHeight = 160, className, value, onChange, placeholder, ...rest }: AutoGrowTextareaProps): React.JSX.Element {
  const ref = React.useRef<HTMLTextAreaElement>(null)

  const resize = React.useCallback(() => {
    const el = ref.current
    if (!el || el.clientWidth === 0) return
    // Measure content, not the textarea's intrinsic rows or its previous height.
    el.style.height = '0px'
    const style = getComputedStyle(el)
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)
    const height = el.scrollHeight + (style.boxSizing === 'border-box' ? border : -padding)
    el.style.height = `${Math.min(height, maxHeight)}px`
  }, [maxHeight])

  React.useLayoutEffect(() => {
    resize()
  }, [resize, value, placeholder])

  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // The sidebar opens from zero width. Its placeholder wraps during the spring,
    // so a mount-only measurement leaves an empty input stuck at maxHeight.
    let width = -1
    const observer = new ResizeObserver(entries => {
      const nextWidth = entries[0]?.contentRect.width ?? 0
      if (nextWidth === width) return // Height writes must not retrigger measurement.
      width = nextWidth
      resize()
    })
    observer.observe(el)
    let active = true
    void document.fonts?.ready.then(() => { if (active) resize() })
    return () => { active = false; observer.disconnect() }
  }, [resize])

  return (
    <textarea
      ref={ref}
      value={value}
      placeholder={placeholder}
      onChange={(event) => {
        onChange?.(event)
        // Controlled text is measured in the layout effect after React commits
        // the value. Only an uncontrolled input needs to measure here.
        if (value == null) resize()
      }}
      style={{ maxHeight }}
      className={cn('workbench-autogrow', 'w-full resize-none overflow-y-auto border-0 bg-transparent font-inherit outline-none focus:shadow-none', className)}
      {...rest}
    />
  )
}
