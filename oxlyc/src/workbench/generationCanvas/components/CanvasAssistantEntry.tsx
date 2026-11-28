import React from 'react'
import { useTranslation } from 'react-i18next'
import { OxlycAILabel } from '../../../design/identity'
import { WorkbenchButton } from '../../../design/workbenchActions'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../../desktop/activeProject'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'

const CanvasAssistantPanel = React.lazy(() => import('./CanvasAssistantPanel'))

type CanvasAssistantEntryProps = {
  defaultCollapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
}

function CanvasAssistantLauncher({ onOpen }: { onOpen: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <aside
      className={cn('generation-canvas-v2-assistant', 'block w-auto h-auto rounded-full')}
      data-collapsed="true"
      aria-label={t('generationCommon.canvas.assistantLauncher')}
    >
      <WorkbenchButton
        className={cn(
          'generation-canvas-v2-assistant__launcher',
          'inline-flex items-center gap-2 h-9 pl-[10px] pr-[14px]',
          'border border-oxlyc-line rounded-full',
          'bg-oxlyc-paper text-oxlyc-ink font-[inherit] text-body-sm font-medium',
          'shadow-oxlyc-sm cursor-pointer',
          'hover:shadow-oxlyc-md hover:-translate-y-px',
        )}
        onClick={onOpen}
      >
        <OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" />
      </WorkbenchButton>
    </aside>
  )
}

export default function CanvasAssistantEntry({
  defaultCollapsed = true,
  onCollapsedChange,
}: CanvasAssistantEntryProps): JSX.Element {
  const projectId = React.useSyncExternalStore(subscribeDesktopActiveProjectIdChange, getDesktopActiveProjectId) ?? ''
  const resetAt = useProjectTaskHistoryState(state => state.cutoffs[projectId] ?? 0)
  const collapsed = useGenerationCanvasStore((state) => state.generationAiCollapsed)
  const messagesLength = useGenerationCanvasStore((state) => state.generationAiMessages.length)
  const draft = useGenerationCanvasStore((state) => state.generationAiDraft)
  const setCollapsed = useGenerationCanvasStore((state) => state.setGenerationAiCollapsed)
  const [shouldLoadPanel, setShouldLoadPanel] = React.useState(
    () => !defaultCollapsed || !collapsed || messagesLength > 0 || draft.trim().length > 0,
  )

  React.useEffect(() => {
    if (shouldLoadPanel) return
    onCollapsedChange?.(collapsed)
  }, [collapsed, onCollapsedChange, shouldLoadPanel])

  React.useEffect(() => {
    if (!collapsed || messagesLength > 0 || draft.trim().length > 0) {
      setShouldLoadPanel(true)
    }
  }, [collapsed, draft, messagesLength])

  const openPanel = React.useCallback(() => {
    setShouldLoadPanel(true)
    setCollapsed(false)
  }, [setCollapsed])

  if (!shouldLoadPanel) {
    return <CanvasAssistantLauncher onOpen={openPanel} />
  }

  return (
    <React.Suspense fallback={<CanvasAssistantLauncher onOpen={openPanel} />}>
      <CanvasAssistantPanel key={`${projectId}:${resetAt}`} onCollapsedChange={onCollapsedChange} />
    </React.Suspense>
  )
}
