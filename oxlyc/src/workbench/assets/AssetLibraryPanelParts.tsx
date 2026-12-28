import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconPhoto } from '@tabler/icons-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design'
import { AssetBrowserThumb } from './AssetBrowserThumb'
import { isAssetGridActivationKey } from './assetLibraryUsage'
import type { AssetRef } from './assetTypes'

export const AssetGridCell = React.memo(function AssetGridCell({
  asset,
  onSelect,
}: {
  asset: AssetRef
  onSelect: (asset: AssetRef) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          draggable={false}
          onClick={() => onSelect(asset)}
          onKeyDown={(event) => {
            if (!isAssetGridActivationKey(event.key)) return
            event.preventDefault()
            onSelect(asset)
          }}
          onDragStart={(event) => event.preventDefault()}
          className="group relative flex aspect-square cursor-pointer items-center justify-center overflow-hidden rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05"
          role="button"
          tabIndex={0}
          aria-label={asset.name}
        >
          <AssetBrowserThumb asset={asset} active tileSize={160} playSize={22} />
          {asset.kind === 'image' && (
            <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-oxlyc-ink px-2 py-0.5 text-micro leading-none text-oxlyc-paper shadow-oxlyc-sm">
              <IconPhoto size={11} stroke={1.8} aria-hidden="true" />
              {t('assetLibrary.image')}
            </span>
          )}
          <span
            className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-pill border border-oxlyc-line bg-oxlyc-paper/85 text-transparent shadow-oxlyc-sm group-hover:text-oxlyc-ink-40"
            aria-hidden="true"
          >
            <IconCheck size={12} stroke={2.4} />
          </span>
          <span className="absolute bottom-0 left-0 right-0 truncate bg-gradient-to-t from-[oklch(0_0_0/0.6)] to-transparent px-1.5 pb-1 pt-2.5 text-micro text-oxlyc-paper">
            {asset.name}
          </span>
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-56 whitespace-normal leading-snug">
        {asset.name} · {t('assetLibrary.selectableProjectAsset')}
      </TooltipContent>
    </Tooltip>
  )
})
