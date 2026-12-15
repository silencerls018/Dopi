import React from 'react'
import { IconTrash, IconLoader2 } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { toast } from '../../ui/toast'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { useDirectorPromptArchiveStore } from '../creation/directorPromptArchiveStore'
import { hasActiveProjectCreationTurn } from '../creation/creationTurnController'
import { persistActiveWorkbenchProjectNow } from './workbenchProjectSession'
import { beginProjectTaskReset, finishProjectTaskReset, useProjectTaskHistoryState } from './projectTaskHistoryState'
import { clearProjectConversationHistory, persistActiveProjectConversations } from '../ai/conversationPersistence'
import { ProjectSaveIndicator } from './ProjectSaveIndicator'
import { ProjectNameField, type RenameProject } from './ProjectNameField'

export function ProjectTaskResetButton({ projectId, projectName, onRenameProject }: {
  projectId?: string | null; projectName?: string; onRenameProject?: RenameProject
}): JSX.Element | null {
  const { t } = useTranslation()
  const [confirming, setConfirming] = React.useState(false)
  const resetting = useProjectTaskHistoryState((state) => state.resettingProjectId === projectId)
  const anyResetting = useProjectTaskHistoryState((state) => state.resettingProjectId !== null)
  if (!projectId) return null
  const reset = async () => {
    if (confirming || anyResetting) return
    setConfirming(true)
    let begun = false
    let resetAt: number | undefined
    try {
      const confirmed = await confirmDialog({
        title: t('projectTaskReset.title', { name: projectName || projectId }),
        message: t('projectTaskReset.scope'),
        confirmLabel: t('projectTaskReset.confirm'), cancelLabel: t('common.cancel'), danger: true, tone: 'danger',
      })
      if (!confirmed) return
      if (getDesktopActiveProjectId() !== projectId) throw new Error(t('projectTaskReset.projectChanged'))
      if (hasActiveProjectCreationTurn(projectId)) throw new Error(t('projectTaskReset.busy'))
      const api = getDesktopBridge()?.projects.resetTaskHistory
      if (!api) throw new Error(t('projectTaskReset.unavailable'))
      beginProjectTaskReset(projectId)
      begun = true
      await persistActiveProjectConversations(projectId)
      const saved = await persistActiveWorkbenchProjectNow()
      if (saved?.id !== projectId) throw new Error(t('projectTaskReset.saveFailed'))
      const result = await api(projectId)
      resetAt = result.resetAt
      // No canvas hydration here: preserve live node/edge/viewport state and every other scene.
      if (getDesktopActiveProjectId() === projectId) {
        useDirectorPromptArchiveStore.getState().hydrate([])
        useWorkbenchStore.getState().discardStoryboardPlan()
      }
      await clearProjectConversationHistory(projectId, result.resetAt)
      if (getDesktopActiveProjectId() === projectId) {
        const persisted = await persistActiveWorkbenchProjectNow()
        if (persisted?.id !== projectId) throw new Error(t('projectTaskReset.refreshNeeded'))
      }
      toast(t('projectTaskReset.success', { count: result.deletedTasks }), 'success')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''), 'error')
    } finally {
      if (begun) finishProjectTaskReset(projectId, resetAt)
      setConfirming(false)
    }
  }
  return <div className="mr-1 inline-flex min-w-0 items-center gap-2 border-r border-workbench-border pr-2">
    {projectName && <ProjectNameField key={'title-' + projectId} projectId={projectId} name={projectName} onRename={onRenameProject} />}
    <ProjectSaveIndicator key={projectId} projectId={projectId} />
    <button type="button" disabled={confirming || anyResetting} onClick={() => { void reset() }}
      title={t(resetting ? 'projectTaskReset.working' : 'projectTaskReset.hint')} aria-label={t('projectTaskReset.button')} aria-busy={resetting}
      className={cn('inline-flex h-7 shrink-0 items-center gap-1.5 rounded-workbench-control border-0 bg-transparent px-2 text-caption text-workbench-muted',
        'cursor-pointer transition-colors hover:bg-workbench-hover hover:text-workbench-danger disabled:cursor-wait disabled:opacity-50')}>
      {resetting ? <IconLoader2 size={15} className="animate-spin" /> : <IconTrash size={15} />}
      <span>{t(resetting ? 'projectTaskReset.workingShort' : 'projectTaskReset.button')}</span>
    </button>
  </div>
}
