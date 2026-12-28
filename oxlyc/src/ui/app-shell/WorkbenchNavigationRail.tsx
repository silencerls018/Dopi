import React from 'react'
import { CANVAS_EDITION } from '../../canvasEdition'
import { useTranslation } from 'react-i18next'
import type { WorkspaceMode } from '../../workbench/workbenchStore'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../design'
import { cn } from '../../utils/cn'
import { DotMatrixIcon, type DotMatrixIconName } from './DotMatrixIcon'
import { NAVIGATION_RAIL_LABEL_CLASS } from './navigationRailStyles'
import { CThinkRailEntry } from './CThinkRailEntry'

export type WorkbenchNavigationProps = {
  workspaceMode: WorkspaceMode
  onWorkspaceModeChange: (mode: WorkspaceMode) => void
  botMode: boolean
  onBotModeChange: (active: boolean) => void
  projectLibraryActive?: boolean
  onOpenSettings?: () => void
}

const RAIL_BUTTON_CLASS = cn(
  'studio-rail__button relative flex w-12 flex-col items-center justify-center gap-1 rounded-oxlyc-sm border-0 bg-transparent py-1.5',
  'cursor-pointer font-inherit text-oxlyc-ink-40 transition-[background,color] duration-[var(--oxlyc-transition-fast)]',
  'hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
)

function RailButton({
  label,
  icon,
  active = false,
  onClick,
}: {
  label: string
  icon: DotMatrixIconName
  active?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            RAIL_BUTTON_CLASS,
            active && 'bg-oxlyc-ink text-oxlyc-paper shadow-oxlyc-sm hover:bg-oxlyc-ink hover:text-oxlyc-paper',
          )}
          aria-label={label}
          aria-pressed={active || undefined}
          onClick={onClick}
        >
          <DotMatrixIcon name={icon} />
          <span className={icon === 'bot' ? 'block w-full min-w-0 whitespace-pre-line text-center font-oxlyc-sans text-micro font-medium leading-tight' : NAVIGATION_RAIL_LABEL_CLASS}>
            {icon === 'bot' ? label.replace(/\s+/, '\n') : label}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

export function WorkbenchNavigationItems({
  workspaceMode,
  onWorkspaceModeChange,
  botMode,
  onBotModeChange,
  projectLibraryActive = false,
  onOpenSettings,
}: WorkbenchNavigationProps): React.JSX.Element {
  const { t } = useTranslation()

  const changeWorkspace = React.useCallback(
    (mode: WorkspaceMode) => {
      if (botMode) onBotModeChange(false)
      onWorkspaceModeChange(mode)
    },
    [botMode, onBotModeChange, onWorkspaceModeChange],
  )

  return (
    <nav className="mt-auto flex w-full flex-col items-center gap-1" aria-label={t('appBar.globalActions')}>
      <RailButton
        label={t('workspace.generationTab')}
        icon="generation"
        active={!projectLibraryActive && !botMode && workspaceMode === 'generation'}
        onClick={() => changeWorkspace('generation')}
      />
      {!CANVAS_EDITION && (
        <>
          <RailButton
            label={t('botMode.button')}
            icon="bot"
            active={botMode && !projectLibraryActive}
            onClick={() => onBotModeChange(projectLibraryActive || !botMode)}
          />
          <RailButton
            label={t('workspace.creationTab')}
            icon="creation"
            active={!projectLibraryActive && !botMode && workspaceMode === 'creation'}
            onClick={() => changeWorkspace('creation')}
          />
          <CThinkRailEntry />
        </>
      )}

      {onOpenSettings ? (
        <>
          <div className="my-1 h-px w-7 shrink-0 bg-oxlyc-line-soft" aria-hidden="true" />
          <RailButton label={t('settings.title')} icon="settings" onClick={onOpenSettings} />
        </>
      ) : null}
    </nav>
  )
}

export function WorkbenchNavigationRail(props: WorkbenchNavigationProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <TooltipProvider delayDuration={180} skipDelayDuration={80}>
      <aside
        className="studio-rail relative z-[50] flex h-full w-[60px] shrink-0 flex-col items-center border-r border-oxlyc-line bg-oxlyc-paper px-2 py-3 text-oxlyc-ink"
        aria-label={t('workspace.switchLabel')}
      >
        <WorkbenchNavigationItems {...props} />
      </aside>
    </TooltipProvider>
  )
}
