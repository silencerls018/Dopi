import React from 'react'
import { cn } from '../utils/cn'
import i18n from '../i18n'
import { isChunkLoadNetworkError } from './chunkLoad'

const CHUNK_AUTO_RELOAD_DELAY_MS = 600
const CHUNK_AUTO_RELOAD_COOLDOWN_MS = 15_000
const CHUNK_AUTO_RELOAD_STORAGE_PREFIX = 'oxlyc.chunk-boundary.auto-reload'
type DesktopReloadBridge = { oxlycDesktop?: { app?: { hardReloadWindow?: () => void } } }

function reloadRendererWindow(): void {
  try {
    const hardReloadWindow = (window as unknown as DesktopReloadBridge).oxlycDesktop?.app?.hardReloadWindow
    if (hardReloadWindow) {
      hardReloadWindow()
      return
    }
  } catch {
    /* fall back to browser reload */
  }
  window.location.reload()
}

function canAutoReloadChunk(label: string, now = Date.now()): boolean {
  try {
    const key = `${CHUNK_AUTO_RELOAD_STORAGE_PREFIX}.${label}`
    const lastReloadedAt = Number(window.sessionStorage.getItem(key) || 0)
    if (Number.isFinite(lastReloadedAt) && now - lastReloadedAt < CHUNK_AUTO_RELOAD_COOLDOWN_MS) return false
    window.sessionStorage.setItem(key, String(now))
    return true
  } catch {
    return true
  }
}

type BoundaryProps = {
  label: string
  children: React.ReactNode
  manualRecovery?: (error: Error, reload: () => void) => React.ReactNode
}

type ChunkTranslationKey =
  | 'router.mainInterface'
  | 'workspace.creation'
  | 'workspace.generation'
  | 'workspace.preview'
  | 'studio.workbench'
  | 'studio.modelSetupPanel'
  | 'studio.assetLibrary'
  | 'studio.promptLibrary'
  | 'studio.handbook'
  | 'studio.generationCanvas'
  | 'studio.aiAssistantEntry'
  | 'studio.filePreview'
  | 'sidebar.categoryPanel'
  | 'sidebar.promptLibrary'
  | 'sidebar.assetLibrary'
  | 'generationCommon.chunk.scene3dEditor'
  | 'generationCommon.chunk.model3dViewer'
  | 'generationCommon.chunk.textEditor'
  | 'generationCommon.chunk.panoramaViewer'
  | 'generationCommon.chunk.composer'
  | 'generationCommon.chunk.stagingCapture'
  | 'generationCommon.chunk.cameraMoveCapture'
  | 'generationCommon.chunk.batchPlan'
  | 'generationCommon.workspace.timelineChunk'

export class ChunkErrorBoundary extends React.Component<BoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  private autoReloadTimer: number | null = null

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    try {
      ;(
        window as unknown as { oxlycDesktop?: { logRendererCrash?: (m: string) => void } }
      ).oxlycDesktop?.logRendererCrash?.(
        `[chunk:${this.props.label}] ${error.name}: ${error.message}\n${error.stack || ''}\n--- componentStack ---\n${info.componentStack || ''}`,
      )
    } catch {
      /* 日志旁路失败不影响降级 UI */
    }
    console.error(`[oxlyc] chunk boundary "${this.props.label}" caught:`, error)
    if (!this.props.manualRecovery && isChunkLoadNetworkError(error) && canAutoReloadChunk(this.props.label)) {
      this.autoReloadTimer = window.setTimeout(reloadRendererWindow, CHUNK_AUTO_RELOAD_DELAY_MS)
    }
  }

  componentWillUnmount(): void {
    if (this.autoReloadTimer !== null) {
      window.clearTimeout(this.autoReloadTimer)
      this.autoReloadTimer = null
    }
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    if (this.props.manualRecovery) return this.props.manualRecovery(this.state.error, reloadRendererWindow)
    const label = this.props.label.startsWith('i18n:')
      ? i18n.t(this.props.label.slice('i18n:'.length) as ChunkTranslationKey)
      : this.props.label
    return (
      <div
        role="alert"
        data-chunk-boundary={this.props.label}
        className={cn(
          'flex h-full w-full min-h-24 flex-col items-center justify-center gap-2 p-4 text-center',
          'rounded-oxlyc border border-oxlyc-line-soft bg-oxlyc-ink-05/60',
        )}
      >
        <span className={cn('text-caption text-oxlyc-ink-80')}>{i18n.t('errors.chunkFailed', { label })}</span>
        <span className={cn('text-micro text-oxlyc-ink-40')}>
          {isChunkLoadNetworkError(this.state.error) ? i18n.t('errors.chunkNetwork') : i18n.t('errors.chunkOther')}
        </span>
        <button
          type="button"
          className={cn(
            'inline-flex h-6 items-center px-2 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper',
            'text-caption text-oxlyc-ink-80 cursor-pointer hover:bg-oxlyc-ink-05',
          )}
          // 重试 = 整页重载：工厂层 importWithRetry 已自动退避重试 2 次吃掉瞬时抖动，
          // 走到降级说明 chunk 持续不可用；React.lazy 一旦 reject 会永久缓存失败、
          // 在同一 JS 上下文里无法复活，只有 reload 拿到全新上下文才可能自愈。
          onClick={reloadRendererWindow}
        >
          {i18n.t('common.reload')}
        </button>
      </div>
    )
  }
}
