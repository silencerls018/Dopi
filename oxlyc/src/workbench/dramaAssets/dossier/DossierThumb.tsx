import { IconBox, IconBuildingSkyscraper, IconUser } from '@tabler/icons-react'
import { useState } from 'react'
import { dramaCardImage } from '../../../../electron/shared/drama/imageVersions'
import type { LibraryDocument } from '../librarySession'
import type { DramaAsset } from '../model'

const icons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }

export function DossierThumb({ doc, asset }: { doc: LibraryDocument; asset: DramaAsset }) {
  const { image, label } = dramaCardImage(doc.generation[asset.id])
  const [failedUrl, setFailedUrl] = useState<string>()
  const src = image?.url && image.url !== failedUrl ? image.url : undefined
  const Icon = icons[asset.category]
  return <span className="dd-thumb" aria-hidden data-drama-preview-asset={asset.id}
    data-drama-preview-src={src} data-drama-preview-label={src && asset.name + ' · ' + label}>
    {src ? <img loading="lazy" draggable={false} alt="" src={src} onError={() => setFailedUrl(src)} />
      : <Icon size="62%" stroke={1.6} />}
  </span>
}
