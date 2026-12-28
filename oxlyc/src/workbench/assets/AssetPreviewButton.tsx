import React from 'react'
import type { PreviewMedia } from './AssetHoverPreview'
import { useAssetHoverPreview } from './useAssetHoverPreview'

export function AssetPreviewButton({ media, onMouseEnter, onMouseLeave, onClick, ...button }: {
  media: PreviewMedia
} & React.ButtonHTMLAttributes<HTMLButtonElement>): React.JSX.Element {
  const preview = useAssetHoverPreview(media, 'choice')
  return <>
    <button type="button" {...button}
      onMouseEnter={event => { onMouseEnter?.(event); preview.onMouseEnter(event) }}
      onMouseLeave={event => { preview.onMouseLeave(); onMouseLeave?.(event) }}
      onClick={event => { preview.onMouseLeave(); onClick?.(event) }} />
    {preview.overlay}
  </>
}
