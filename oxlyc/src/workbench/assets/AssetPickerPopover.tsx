import React from 'react'
import { BodyPortal } from '../../design'

// 把 AssetPicker 渲染到 body(BodyPortal),用 fixed 定位贴锚点 —— 逃出 composer 卡的 overflow-auto 裁剪
// (规范 §5:选择器绝不能被裁;之前 absolute 在卡内被切掉一大半、上传按钮看不见)。
// 下方空间不够则向上翻转;左右 clamp 进视口;外部点击 / Esc 关闭。

const MARGIN = 8
const GAP = 4

type PickerPlacement = { top: number; left: number; maxHeight: number; placement: 'above' | 'below' | 'left' | 'right' }

export function resolveAssetPickerPlacement(input: {
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left'> & { right?: number }
  popupWidth: number
  popupHeight: number
  viewportWidth: number
  viewportHeight: number
  preferSide?: boolean
}): PickerPlacement {
  const right = input.anchor.right ?? input.anchor.left
  if (input.preferSide && (input.viewportWidth - MARGIN - right - GAP >= input.popupWidth || input.anchor.left - MARGIN - GAP >= input.popupWidth)) {
    const placement = input.viewportWidth - MARGIN - right - GAP >= input.popupWidth ? 'right' : 'left'
    const maxHeight = Math.max(0, input.viewportHeight - MARGIN * 2)
    return {
      placement, maxHeight,
      left: placement === 'right' ? right + GAP : input.anchor.left - GAP - input.popupWidth,
      top: Math.max(MARGIN, Math.min(input.anchor.top, input.viewportHeight - MARGIN - Math.min(input.popupHeight, maxHeight))),
    }
  }
  const below = Math.max(0, input.viewportHeight - MARGIN - input.anchor.bottom - GAP)
  const above = Math.max(0, input.anchor.top - GAP - MARGIN)
  const placement = input.popupHeight <= below || below >= above ? 'below' : 'above'
  const maxHeight = Math.max(0, placement === 'below' ? below : above)
  const visibleHeight = Math.min(input.popupHeight, maxHeight)
  const top = placement === 'below'
    ? input.anchor.bottom + GAP
    : Math.max(MARGIN, input.anchor.top - GAP - visibleHeight)
  const left = Math.max(
    MARGIN,
    Math.min(input.anchor.left, input.viewportWidth - MARGIN - input.popupWidth),
  )
  return { top, left, maxHeight, placement }
}

export default function AssetPickerPopover({ anchorRef, onClose, children }: { anchorRef: React.RefObject<HTMLElement>; onClose: () => void; children: React.ReactNode }): JSX.Element {
  const popRef = React.useRef<HTMLDivElement>(null)
  const [pos, setPos] = React.useState<PickerPlacement | null>(null)

  const updatePosition = React.useCallback(() => {
    const anchor = anchorRef.current
    const pop = popRef.current
    if (!anchor || !pop) return
    const a = anchor.getBoundingClientRect()
    const next = resolveAssetPickerPlacement({
      anchor: a,
      popupWidth: pop.offsetWidth || 300,
      popupHeight: pop.offsetHeight || 360,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      preferSide: anchor.closest('[data-reference-rail-orientation]')?.getAttribute('data-reference-rail-orientation') === 'vertical',
    })
    setPos((current) => current && current.top === next.top && current.left === next.left && current.maxHeight === next.maxHeight && current.placement === next.placement ? current : next)
  }, [anchorRef])

  // 首次渲染、素材异步加载后的尺寸变化、窗口缩放都重新定位。
  React.useLayoutEffect(() => {
    updatePosition()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition)
    if (anchorRef.current) observer?.observe(anchorRef.current)
    if (popRef.current) observer?.observe(popRef.current)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [anchorRef, updatePosition])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (popRef.current?.contains(t) || anchorRef.current?.contains(t)) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [anchorRef, onClose])

  return (
    <>
      <BodyPortal>
        <div
          ref={popRef}
          data-asset-picker-popover
          data-placement={pos?.placement}
          style={{
            position: 'fixed',
            top: pos?.top ?? -9999,
            left: pos?.left ?? -9999,
            maxHeight: pos?.maxHeight,
            '--asset-picker-max-height': pos ? `${pos.maxHeight}px` : '70vh',
            zIndex: 60,
            visibility: pos ? 'visible' : 'hidden',
          } as React.CSSProperties}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      </BodyPortal>
    </>
  )
}
