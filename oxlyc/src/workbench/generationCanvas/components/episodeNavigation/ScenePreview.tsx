import { useMemo } from 'react'
import { IconPhoto } from '@tabler/icons-react'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { DeferredNodeImage } from '../../nodes/DeferredNodeMedia'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from '../../../project/projectRecordSchema'

function firstImage(nodes: readonly GenerationCanvasNode[]) {
  return nodes.find(node => node?.result?.type === 'image' && node.result.url)?.result
}

/** Only resolve the five visible covers or the single hovered scene, never the whole project. */
export function ScenePreview({ canvas }: { canvas: ProjectGenerationCanvasEntry }) {
  const live = useProjectCanvasStore(s => s.activeCanvasId === canvas.id)
  const current = useGenerationCanvasStore(s => live ? firstImage(s.nodes) : undefined)
  const saved = useMemo(() => live ? undefined : firstImage(canvas.snapshot?.nodes ?? []), [live, canvas.snapshot])
  const result = live ? current : saved
  return (
    <span className="scene-picker-thumb" aria-hidden="true">
      {result?.url ? <DeferredNodeImage readOnly src={result.url} previewSrc={result.thumbnailUrl}
        displayWidth={48} alt="" className="h-full w-full object-cover" /> : <IconPhoto size={16} stroke={1.5} />}
    </span>
  )
}
