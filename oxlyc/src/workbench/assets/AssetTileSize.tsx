import { useTranslation } from 'react-i18next'
import { min, max, useAssetTileSize, setAssetTileSize } from './useAssetTileSize'

export function AssetTileSize({ wide = false }: { wide?: boolean }) {
  const { t } = useTranslation()
  const value = useAssetTileSize()
  const label = t('assetLibrary.picker.thumbnailSize')
  return <label className={wide ? 'ml-auto flex items-center gap-2 text-caption text-oxlyc-ink-60' : 'ml-auto flex items-center gap-2'}>
    <span>{label}</span>
    <input type="range" min={min} max={max} step={8} value={value} aria-label={label}
      onChange={event => setAssetTileSize(event.currentTarget.valueAsNumber)}
      className={wide ? 'w-36 accent-oxlyc-accent' : 'w-24 accent-oxlyc-accent'} />
  </label>
}
