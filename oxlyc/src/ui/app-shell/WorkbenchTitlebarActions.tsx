import { ThemeToggleButton } from '../theme/ThemeToggleButton'
import { PerformanceModeButton } from '../../media/PerformanceModeButton'
import { TaskCenterButton } from '../../workbench/taskCenter/TaskCenterButton'
import { MusicButton } from '../../workbench/music/MusicButton'
import { ProjectTaskResetButton } from '../../workbench/project/ProjectTaskResetButton'
import type { RenameProject } from '../../workbench/project/ProjectNameField'

export function WorkbenchTitlebarActions({
  onRevealTaskNode,
  projectId,
  projectName,
  onRenameProject,
}: {
  onRevealTaskNode?: (nodeId: string) => void
  projectId?: string | null
  projectName?: string
  onRenameProject?: RenameProject
}): JSX.Element {
  return (
    <div className="app-no-drag inline-flex h-full shrink-0 items-center gap-0.5 px-1">
      <ProjectTaskResetButton projectId={projectId} projectName={projectName} onRenameProject={onRenameProject} />
      <MusicButton />
      <PerformanceModeButton />
      <ThemeToggleButton className="shrink-0" />
      <TaskCenterButton {...(onRevealTaskNode ? { onRevealNode: onRevealTaskNode } : {})} />
    </div>
  )
}
