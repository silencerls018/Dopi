import React from 'react'
import { IconBrush, IconCube, IconFileText, IconMovie, IconMusic, IconPhoto, IconSparkles } from '@tabler/icons-react'
import { OxlycImage } from '../../../../design/media'
import { useCanvasPerformanceStore } from '../../../../media/canvasPerformanceStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import type { GenerationNodeResult } from '../../model/generationCanvasTypes'
import { paintNodeThumbnail, localNodeThumbnail } from '../nodeThumbnail'

const icons = {
  text: IconFileText, video: IconMovie, audio: IconMusic, image: IconPhoto,
  model3d: IconCube, scene3d: IconCube, whiteboard: IconBrush, cthink: IconSparkles,
}
const frame: React.CSSProperties = {
  display: 'grid', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)', placeItems: 'center', width: '100%', height: '100%', pointerEvents: 'none',
  overflow: 'hidden', borderRadius: 'inherit', background: 'linear-gradient(145deg,#fff4fa,#ddd8ff)', color: '#72549c',
}
const media: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', minWidth: 0, minHeight: 0 }

/** Decorative miniature shared by the character and her conversation chip. */
export const PetNodePreview = React.memo(function PetNodePreview({ nodeId, version }: { nodeId: string; version?: GenerationNodeResult }) {
  const node = useGenerationCanvasStore(state => version ? undefined : state.nodes.find(item => item.id === nodeId))
  const result = version ?? node?.result
  const cached = useCanvasPerformanceStore(state => result?.url ? state.entries[result.url]?.result?.url : undefined)
  const thumb = result && localNodeThumbnail(result, cached)
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const [painted, setPainted] = React.useState(false)
  const [failed, setFailed] = React.useState<string>()
  React.useLayoutEffect(() => {
    setPainted(!!(canvas.current && result && paintNodeThumbnail(canvas.current, nodeId, result, thumb)))
  }, [nodeId, result, thumb])
  const kind = result?.type ?? node?.kind ?? 'image'
  const Icon = kind in icons ? icons[kind as keyof typeof icons] : IconPhoto
  return <span data-pet-node-preview={nodeId} aria-hidden="true" style={frame}>
    <canvas ref={canvas} hidden={!painted} style={media} />
    {!painted && (node?.meta?.source === 'script-file' ? <b style={{ fontSize: 9 }}>{String(node.meta.scriptFormat)}</b> : thumb && thumb !== failed
      ? <OxlycImage src={thumb} style={media} onError={() => setFailed(thumb)} />
      : <Icon size="58%" stroke={1.7} />)}
  </span>
})
