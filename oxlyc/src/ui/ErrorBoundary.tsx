import React from 'react'
import i18n from '../i18n'
import { AuthorSupport } from './support/AuthorSupport'

type Props = { children: React.ReactNode }
type State = { error: Error | null; info: string }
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

/**
 * 根 ErrorBoundary（多维审计 P0-8）：渲染层任意抛错时，给可读兜底 + 可复制错误，
 * 而不是整屏白让用户/维护者盲修。错误同时打到主进程崩溃日志（若桥可用）。
 */
export class RootErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null, info: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const detail = info.componentStack || ''
    this.setState({ info: detail })
    // 落到主进程崩溃日志（contextBridge 暴露的话）；否则至少 console。
    try {
      ;(window as unknown as { oxlycDesktop?: { logRendererCrash?: (m: string) => void } }).oxlycDesktop?.logRendererCrash?.(
        `${error.name}: ${error.message}\n${error.stack || ''}\n--- componentStack ---${detail}`,
      )
    } catch {
      /* ignore */
    }
    console.error('[oxlyc] renderer crashed:', error, detail)
  }

  private handleCopy = (): void => {
    const { error, info } = this.state
    const text = `${error?.name}: ${error?.message}\n${error?.stack || ''}\n--- componentStack ---${info}`
    void navigator.clipboard?.writeText(text).catch(() => undefined)
  }

  render(): React.ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-oxlyc-bg p-8 text-oxlyc-ink">
        <div className="max-w-lg rounded-oxlyc border border-oxlyc-line bg-white p-6 shadow-oxlyc-md">
          <h1 className="text-title font-oxlyc-display">{i18n.t('errors.rootTitle')}</h1>
          <p className="mt-2 text-body text-oxlyc-ink-soft">
            {i18n.t('errors.rootDescription')}
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded-oxlyc bg-oxlyc-bg p-3 text-caption text-oxlyc-ink-soft">
            {error.name}: {error.message}
          </pre>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="rounded-oxlyc bg-oxlyc-ink px-3 py-1.5 text-body-sm text-white"
              onClick={reloadRendererWindow}
            >
              {i18n.t('common.reload')}
            </button>
            <button
              type="button"
              className="rounded-oxlyc border border-oxlyc-line px-3 py-1.5 text-body-sm"
              onClick={this.handleCopy}
            >
              {i18n.t('errors.copyDetails')}
            </button>
          </div>
          <AuthorSupport className="mt-4 border-t border-oxlyc-line-soft pt-3" />
        </div>
      </div>
    )
  }
}
