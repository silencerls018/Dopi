import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react'

type Size = { width: number; height: number }
type Frame = Size & { left: number; top: number }
type Gesture = { kind: 'move' | 'resize'; frame: Frame; x: number; y: number; pointerId: number }
const sizeKey = 'oxlyc:drama-library:window-size:v1'
const keyboardSteps: Record<string, [number, number]> = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }

function readSize(): Size | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(sizeKey) ?? 'null') as Size | null
    if (stored && Number.isFinite(stored.width) && stored.width > 0 && Number.isFinite(stored.height) && stored.height > 0) return stored
  } catch { /* A new profile or restricted storage starts with the default size. */ }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)))

function fitWindow(size?: Size, position?: Pick<Frame, 'left' | 'top'>): Frame {
  const gap = window.innerWidth < 640 || window.innerHeight < 480 ? 6 : 12
  const width = clamp(size?.width ?? Math.min(1280, window.innerWidth * .9), 520, window.innerWidth - gap * 2)
  const height = clamp(size?.height ?? Math.min(860, window.innerHeight * .88), 440, window.innerHeight - gap * 2)
  return { width, height,
    left: clamp(position?.left ?? (window.innerWidth - width) / 2, gap, window.innerWidth - width - gap),
    top: clamp(position?.top ?? (window.innerHeight - height) / 2, gap, window.innerHeight - height - gap) }
}

export function useDramaLibraryWindow(dialog: RefObject<HTMLDialogElement | null>, native: boolean) {
  const [maximized, setMaximized] = useState(false)
  const size = useRef<Size | undefined>(undefined)
  const position = useRef<Pick<Frame, 'left' | 'top'> | undefined>(undefined)
  const gesture = useRef<Gesture | null>(null)

  const paint = useCallback(() => {
    const style = dialog.current?.style
    const frame = fitWindow(size.current, position.current)
    for (const [property, value] of Object.entries(frame)) style?.setProperty('--drama-window-' + property, value + 'px')
  }, [dialog])
  useLayoutEffect(() => {
    if (!native) { size.current = readSize(); paint() }
    const element = dialog.current
    const observer = new ResizeObserver(([entry]) => {
      element?.toggleAttribute('data-compact-window', entry.borderBoxSize[0].inlineSize <= 760)
    })
    if (element) observer.observe(element)
    if (!native) window.addEventListener('resize', paint)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', paint)
    }
  }, [dialog, paint, native])

  const saveSize = () => {
    try {
      if (size.current) localStorage.setItem(sizeKey, JSON.stringify(size.current))
      else localStorage.removeItem(sizeKey)
    } catch { /* Window sizing still works when storage is unavailable. */ }
  }
  const reset = () => {
    size.current = undefined
    position.current = undefined
    paint()
    saveSize()
  }
  const fitSize = (base: Frame, dw: number, dh: number) => {
    const bounds = fitWindow({ width: window.innerWidth, height: window.innerHeight })
    size.current = {
      width: clamp(base.width + dw, 520, bounds.left + bounds.width - base.left),
      height: clamp(base.height + dh, 440, bounds.top + bounds.height - base.top),
    }
    position.current = { left: base.left, top: base.top }
    paint()
  }
  const pointerDown = (event: PointerEvent<HTMLElement>, kind: Gesture['kind']) => {
    if (maximized || !event.isPrimary || event.button !== 0 || gesture.current) return
    if (kind === 'move' && (event.target as Element).closest('nav, button, input, select, summary, a')) return
    gesture.current = { kind, frame: fitWindow(size.current, position.current),
      x: event.clientX, y: event.clientY, pointerId: event.pointerId }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const pointerMove = (event: PointerEvent<HTMLElement>) => {
    const drag = gesture.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (drag.kind === 'resize') fitSize(drag.frame, dx, dy)
    else {
      position.current = { left: drag.frame.left + dx, top: drag.frame.top + dy }
      paint()
    }
  }
  const finish = (event: PointerEvent<HTMLElement>) => {
    if (gesture.current?.pointerId !== event.pointerId) return
    if (gesture.current.kind === 'resize') saveSize()
    gesture.current = null
  }
  const pointers = { onPointerMove: pointerMove, onLostPointerCapture: finish }
  const toggle = () => setMaximized(value => !value)
  return {
    maximized, toggle,
    titleProps: {
      ...pointers, onPointerDown: (event: PointerEvent<HTMLElement>) => pointerDown(event, 'move'),
      onDoubleClick: (event: MouseEvent<HTMLElement>) => {
        if (!(event.target as Element).closest('nav, button, input, select, summary, a')) toggle()
      },
    },
    gripProps: {
      ...pointers, onPointerDown: (event: PointerEvent<HTMLButtonElement>) => pointerDown(event, 'resize'),
      onDoubleClick: reset,
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); reset(); return }
        const delta = keyboardSteps[event.key]
        if (!delta) return
        event.preventDefault()
        fitSize(fitWindow(size.current, position.current), delta[0], delta[1])
        saveSize()
      },
    },
  }
}
