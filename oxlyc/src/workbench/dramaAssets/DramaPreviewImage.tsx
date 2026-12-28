import { assetText } from './assetText'
import type { ReactNode } from 'react'
import './dramaPreviewImage.css'

export function DramaPreviewImage({ src, label, assetId, sourceName, children }: {
  src: string; label: string; assetId?: string; sourceName?: string; children: ReactNode
}) {
  return (
    <span className="drama-preview-picture" role="group" tabIndex={0}
      data-drama-preview-src={src} data-drama-preview-label={label}
      data-drama-preview-asset={assetId} data-drama-preview-name={sourceName}
      aria-label={label} aria-keyshortcuts="Space" title={assetText('按空格查看大图')}>
      {children}
    </span>
  )
}
