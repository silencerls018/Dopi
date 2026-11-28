import type { ReactNode } from 'react'
import './dramaPreviewImage.css'

export function DramaPreviewImage({ src, label, children }: { src: string; label: string; children: ReactNode }) {
  return (
    <span className="drama-preview-picture" role="group" tabIndex={0}
      data-drama-preview-src={src} data-drama-preview-label={label}
      aria-label={label} aria-keyshortcuts="Space" title="按空格查看大图">
      {children}
    </span>
  )
}
