import React from 'react'
import { BodyPortal } from '../../design'
import { onOutsideAssetPicker, positionAssetPicker } from './assetPickerPlacement'

// 把 AssetPicker 渲染到 body(BodyPortal),用 fixed 定位贴锚点 —— 逃出 composer 卡的 overflow-auto 裁剪
// (规范 §5:选择器绝不能被裁;之前 absolute 在卡内被切掉一大半、上传按钮看不见)。
// 下方空间不够则向上翻转;左右 clamp 进视口;外部点击 / Esc 关闭。

export default function AssetPickerPopover({ anchorRef, onClose, children }: { anchorRef: React.RefObject<HTMLElement | null>; onClose: () => void; children: React.ReactNode }): React.JSX.Element {
  const popRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const anchor = anchorRef.current
    const pop = popRef.current
    if (!anchor || !pop) return
    return positionAssetPicker(pop, anchor).destroy
  }, [anchorRef])

  React.useEffect(() => {
    if (!popRef.current) return
    const stop = onOutsideAssetPicker(popRef.current, onClose, anchorRef.current ?? undefined)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      stop()
      document.removeEventListener('keydown', onKey)
    }
  }, [anchorRef, onClose])

  return (
    <BodyPortal>
      <div ref={popRef} data-asset-picker-popover onPointerDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </BodyPortal>
  )
}
