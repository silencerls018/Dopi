// 任务中心面板（右上浮卡，照 OnboardingFloatingPanel 模式：不遮画布、不 dim、ESC/点外关）。
// 方案：docs/archive/plan/2026-08-02-task-center-queue.md，样张 2026-08-02 拍板。
//
// 对话框和关闭操作立即可用，任务行与生成操作仅在面板可见时加载。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Portal } from '@mantine/core'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import './taskCenterPanel.css'
import { ChunkErrorBoundary } from '../../ui/ChunkErrorBoundary'
import { importWithRetry } from '../../ui/chunkLoad'
import type { buildTaskCenterView } from './taskCenterEntries'

const PANEL_WIDTH = 380
const TOP_OFFSET = 64
const RIGHT_OFFSET = 12

// React.lazy 会缓存失败。首次实例在模块级创建，用户重试时只重建明细，不刷新工作台。
const createContent = () => React.lazy(() => importWithRetry(() => import('./TaskCenterPanelContent')))
const initialContent = { attempt: 0, Content: createContent() }

type Props = {
  opened: boolean
  findNode: Parameters<typeof buildTaskCenterView>[0]['findNode']
  onClose: () => void
  /** 点某一行 → 切到生成区并选中该节点。 */
  onRevealNode?: (nodeId: string) => void
}

export function TaskCenterPanel({ opened, findNode, onClose, onRevealNode }: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const panelRef = React.useRef<HTMLDivElement>(null)
  const [{ attempt, Content }, setContent] = React.useState(initialContent)

  React.useEffect(() => {
    if (!opened) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [opened, onClose])

  React.useEffect(() => {
    if (!opened) return
    const cleanup = { current: () => {} }
    // rAF 延一帧再挂，否则「点开按钮」那次 mousedown 会立刻把自己关掉。
    const frame = window.requestAnimationFrame(() => {
      const handler = (event: MouseEvent) => {
        // 标题栏按钮自身通过 click 切换，不能在 mousedown 时先关再开。
        if (event.target instanceof Element && event.target.closest('[data-task-center-trigger]')) return
        if (panelRef.current && !panelRef.current.contains(event.target as Node)) onClose()
      }
      window.addEventListener('mousedown', handler)
      cleanup.current = () => window.removeEventListener('mousedown', handler)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      cleanup.current()
    }
  }, [opened, onClose])

  if (!opened) return null

  return (
    <Portal>
      <div
        ref={panelRef}
        role="dialog"
        aria-label={t('taskCenter.title')}
        data-oxlyc-right-panel="tasks"
        className="task-center-panel flex flex-col overflow-hidden bg-oxlyc-paper border border-oxlyc-line shadow-oxlyc-lg"
        style={{
          position: 'fixed',
          top: TOP_OFFSET,
          right: RIGHT_OFFSET,
          width: `min(${PANEL_WIDTH}px, calc(100vw - 24px))`,
          maxHeight: `calc(100vh - ${TOP_OFFSET + 16}px)`,
          borderRadius: 'var(--oxlyc-radius-lg)',
          zIndex: 4000,
          animation: 'oxlyc-panel-pop 140ms cubic-bezier(.2, .7, .3, 1)',
        }}
      >
        <div className="task-center-panel__header flex items-center gap-2 px-3.5 pt-3 pb-2.5 border-b border-oxlyc-line">
          <DotMatrixIcon name="tasks" size={22} className="text-oxlyc-ink-80" />
          <span className="text-title text-oxlyc-ink">{t('taskCenter.title')}</span>
          <span className="flex-1" />
          <button
            type="button"
            aria-label={t('taskCenter.close')}
            onClick={onClose}
            className="oxlyc-feedback__close inline-flex items-center justify-center"
          >
            <DotMatrixIcon name="close" size={18} />
          </button>
        </div>

        <ChunkErrorBoundary
          key={attempt}
          label="i18n:taskCenter.title"
          manualRecovery={() => (
            <div role="alert" className="flex items-center justify-center gap-2 p-4 text-caption text-oxlyc-ink-80">
              {t('errors.chunkFailed', { label: t('taskCenter.title') })}
              <button
                type="button"
                className="rounded-oxlyc-sm border border-oxlyc-line px-2 hover:bg-oxlyc-ink-05"
                onClick={() => setContent({ attempt: attempt + 1, Content: createContent() })}
              >
                {t('common.retry')}
              </button>
            </div>
          )}
        >
          <React.Suspense fallback={
            <div role="status" className="p-4 text-center text-caption text-oxlyc-ink-60">{t('common.loading')}</div>
          }>
            <Content findNode={findNode} {...(onRevealNode ? { onRevealNode } : {})} />
          </React.Suspense>
        </ChunkErrorBoundary>

        <style>{`
          @keyframes oxlyc-panel-pop {
            from { opacity: 0; transform: translateY(-4px) scale(0.985); }
            to   { opacity: 1; transform: translateY(0) scale(1); }
          }
        `}</style>
      </div>
    </Portal>
  )
}
