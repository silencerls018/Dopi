import { stickerImage, type StickerKind } from './stickerCatalog'

export function StickerArt({ kind, surface = 'icon' }: { kind: StickerKind; surface?: 'icon' | 'stamp' }): React.JSX.Element {
  return <img className="canvas-sticker-art" alt="" aria-hidden="true" draggable={false} src={stickerImage(kind, surface)} />
}
