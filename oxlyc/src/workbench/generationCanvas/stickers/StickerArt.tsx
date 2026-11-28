import React from 'react'
import { stickerSvg, type StickerKind } from './stickerCatalog'

export function StickerArt({ kind }: { kind: StickerKind }): JSX.Element {
  return <span className="canvas-sticker-art" aria-hidden="true" dangerouslySetInnerHTML={{ __html: stickerSvg(kind) }} />
}
