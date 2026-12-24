import { DramaAssetsEntry } from '../../workbench/dramaAssets/DramaAssetsEntry'
import { ProjectNameField, type RenameProject } from '../../workbench/project/ProjectNameField'
import { sceneCanvasTitle } from '../../workbench/project/projectCanvasIdentity'
import { useProjectCanvasStore } from '../../workbench/project/projectCanvasStore'
import './workbenchProjectHeading.css'

type Props = {
  projectId: string
  projectName?: string
  onRenameProject?: RenameProject
  canvasActive: boolean
}

function CurrentScene({ projectId }: Pick<Props, 'projectId'>) {
  const scene = useProjectCanvasStore(state => state.projectId === projectId
    ? state.canvases.find(item => item.id === state.activeCanvasId)
    : undefined)
  if (!scene) return null
  return (
    <span className="workbench-current-scene truncate" title={sceneCanvasTitle(scene)}>
      <span className="canvas-scene-switcher__name">{scene.name}</span>
      {scene.sceneSummary && <span className="workbench-current-scene__summary"> · {scene.sceneSummary}</span>}
    </span>
  )
}

export function WorkbenchProjectHeading({ projectId, projectName, onRenameProject, canvasActive }: Props) {
  return (
    <div className="workbench-project-heading app-no-drag inline-flex min-w-0 items-center gap-1 text-caption">
      {projectName && <ProjectNameField projectId={projectId} name={projectName} onRename={onRenameProject} />}
      {canvasActive && <>
        <CurrentScene projectId={projectId} />
        <div className="workbench-drama-actions inline-flex shrink-0 items-center">
          <DramaAssetsEntry projectId={projectId} />
        </div>
      </>}
    </div>
  )
}
