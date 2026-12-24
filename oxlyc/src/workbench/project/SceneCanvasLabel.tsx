import type { ProjectGenerationCanvasEntry } from './projectRecordSchema'
import { sceneCanvasTitle } from './projectCanvasIdentity'

type Scene = Pick<ProjectGenerationCanvasEntry, 'name' | 'sceneSummary'>

export function SceneCanvasLabel({ scene }: { scene: Scene }) {
  return (
    <span className="block min-w-0 truncate" title={sceneCanvasTitle(scene)}>
      {scene.name}
      {scene.sceneSummary && <span aria-hidden className="font-normal text-oxlyc-ink-60"> · {scene.sceneSummary}</span>}
    </span>
  )
}
