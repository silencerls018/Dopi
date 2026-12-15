import React from 'react'
import { BodyPortal } from '../../design'
import { resolveAssetPickerPlacement, type PickerPlacement } from './assetPickerPlacement'

// 把 AssetPicker 渲染到 body(BodyPortal),用 fixed 定位贴锚点 —— 逃出 composer 卡的 overflow-auto 裁剪
// (规范 §5:选择器绝不能被裁;之前 absolute 在卡内被切掉一大半、上传按钮看不见)。
// 下方空间不够则向上翻转;左右 clamp 进视口;外部点击 / Esc 关闭。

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
