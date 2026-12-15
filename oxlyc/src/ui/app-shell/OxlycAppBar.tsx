import { useTranslation } from 'react-i18next'
import type { WorkspaceMode } from '../../workbench/workbenchStore'
import { OxlycBrand } from '../../design'
import { cn } from '../../utils/cn'
import { handleWindowTitlebarDoubleClick } from './windowTitlebarDoubleClick'
import { WorkbenchTitlebarActions } from './WorkbenchTitlebarActions'

// Windows 的品牌由 WorkbenchShell 自绘标题栏承载；其他平台在本栏显示品牌。
const isWindows = window.oxlycDesktop?.platform === 'win32'

type OxlycAppBarProps = {
  workspaceMode: WorkspaceMode
  onWorkspaceModeChange: (mode: WorkspaceMode) => void
  projectName?: string
  projectId?: string | null
  onBackToLibrary?: () => void
  onOpenSettings?: () => void
  onRenameProject?: (name: string) => void
  botMode?: boolean
  onBotModeChange?: (active: boolean) => void
  onRevealTaskNode?: (nodeId: string) => void
}

export default function OxlycAppBar({ workspaceMode, onRevealTaskNode, projectId, projectName, onRenameProject }: OxlycAppBarProps): JSX.Element {
  const { t } = useTranslation()

  return (
    <header
      className={cn(
        'oxlyc-appbar',
        isWindows && 'app-drag',
        'relative z-[120] grid grid-cols-[minmax(0,1fr)_auto] items-center',
        'h-[var(--workbench-topbar-height)] px-[18px]',
        'border-b border-workbench-border bg-workbench-surface',
        'max-[700px]:gap-x-1.5 max-[700px]:px-2',
      )}
      data-workspace-mode={workspaceMode}
      aria-label={t('appBar.workspace')}
      onDoubleClick={handleWindowTitlebarDoubleClick}
    >
      <div
        className={cn(
          'oxlyc-appbar__left',
          'app-no-drag',
          'inline-flex items-center justify-self-start gap-3 min-w-0',
          'max-[700px]:gap-0',
        )}
      >
        {!isWindows ? (
          <>
            {/* 品牌回归纯品牌（§1.5 归位）：过去这颗钮一钮四用（品牌 + 上手手册 + 明暗 + 检查更新），
                四件事已各自归位到设置「关于」/「通用」，这里只剩标识、不再是功能入口。 */}
            <span className={cn('oxlyc-appbar__brand', 'inline-flex items-center')}>
              <OxlycBrand />
            </span>
            <span
              className={cn('oxlyc-appbar__divider', 'w-px h-[18px] bg-workbench-border', 'max-[700px]:hidden')}
              aria-hidden="true"
            />
          </>
        ) : null}

      </div>
      <div className="app-no-drag inline-flex items-center justify-self-end">
        <WorkbenchTitlebarActions projectId={projectId} projectName={projectName} onRenameProject={onRenameProject} {...(onRevealTaskNode ? { onRevealTaskNode } : {})} />
      </div>
    </header>
  )
}
