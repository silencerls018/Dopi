import React from 'react'
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual'
import type { AssetRef } from './assetTypes'
import { assetGridRows } from './assetGridRows'

export function VirtualAssetGrid({ assets, tileSize, scrollElement, renderAsset }: {
  assets: AssetRef[]
  tileSize: number
  scrollElement: HTMLDivElement | null
  renderAsset: (asset: AssetRef) => React.ReactNode
}): React.JSX.Element {
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    if (!scrollElement) return
    const measure = () => {
      if (!scrollElement.clientWidth) return // keep geometry while the panel is hidden
      const style = getComputedStyle(scrollElement)
      setWidth(scrollElement.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scrollElement)
    return () => observer.disconnect()
  }, [scrollElement])
  const columns = Math.max(1, Math.floor((width + 12) / (tileSize + 12)))
  const rowHeight = Math.max(64, Math.round(tileSize * 0.72)) + 52
  const rows = React.useMemo(() => {
    return assetGridRows(assets, columns).map(row => ({ ...row, height: row.audio ? 108 : rowHeight }))
  }, [assets, columns, rowHeight])
  const virtualizer = useVirtualizer({
    count: rows.length, getScrollElement: () => scrollElement,
    estimateSize: index => rows[index].height,
    overscan: 3,
    observeElementRect: (instance, notify) => observeElementRect(instance, (rect) => {
      if (rect.width > 0 && rect.height > 0) notify(rect)
    }),
  })
  React.useLayoutEffect(() => { virtualizer.measure() }, [rows, virtualizer])
  return <div data-virtual-asset-grid="true" style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
    {virtualizer.getVirtualItems().map((row) => <div key={row.key} data-index={row.index}
      style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: rows[row.index].height, boxSizing: 'border-box',
        transform: `translateY(${row.start}px)`, paddingBottom: 12, display: 'grid', gap: 12,
        gridTemplateColumns: `repeat(${rows[row.index].audio ? 1 : columns}, minmax(0, 1fr))`, alignItems: 'start' }}>
      {rows[row.index].assets.map(renderAsset)}
    </div>)}
  </div>
}
