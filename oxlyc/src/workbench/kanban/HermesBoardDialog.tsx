import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'

export function HermesBoardDialog({
  projectId,
  onClose,
}: {
  projectId?: string | null
  onClose: () => void
}): React.JSX.Element {
  useTranslation()
  const frame = React.useRef<HTMLIFrameElement>(null)
  const [board, setBoard] = React.useState('')
  const [ready, setReady] = React.useState(false)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    let disposed = false
    const id = projectId?.trim()
    const resolveBoard = async () => {
      const hash = id && id !== 'local' ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)) : null
      const slug = hash
        ? `oxlyc-${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0'))
            .join('')
            .slice(0, 20)}`
        : 'default'
      if (!disposed) setBoard(slug)
    }
    void resolveBoard().catch((cause) => setError(String(cause)))
    return () => {
      disposed = true
    }
  }, [projectId])
  React.useEffect(() => {
    const timeout = window.setTimeout(() => setError('官方看板加载超时，请完整重启 Dopi 后重试。'), 30_000)
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data?.channel !== 'oxlyc-hermes-capabilities') return
      const message = event.data
      if (message.kind === 'ready') {
        clearTimeout(timeout)
        setReady(true)
        return
      }
      if (message.kind !== 'api' || typeof message.id !== 'string') return
      const respond = (ok: boolean, result?: unknown, error?: string) =>
        frame.current?.contentWindow?.postMessage(
          {
            channel: 'oxlyc-hermes-capabilities',
            kind: 'response',
            id: message.id,
            ok,
            result,
            error,
          },
          '*',
        )
      const api = getDesktopBridge()?.kanban?.desktopApi
      if (!api) {
        setError('看板接口尚未加载，请完全退出并重新启动 Dopi。')
        respond(false, undefined, '看板接口尚未加载')
        return
      }
      void api(message.payload)
        .then((result) => respond(true, result))
        .catch((cause) => {
          const detail = cause instanceof Error ? cause.message : String(cause)
          respond(false, undefined, detail)
        })
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('message', receive)
    window.addEventListener('keydown', escape)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('message', receive)
      window.removeEventListener('keydown', escape)
    }
  }, [onClose])
  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 p-4"
      onWheel={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={uiText('officialHermesBoard')}
        className="flex h-[92vh] w-[96vw] min-h-0 flex-col overflow-hidden rounded-xl border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg"
      >
        <header className="flex h-10 shrink-0 items-center justify-between border-b border-oxlyc-line px-3 text-oxlyc-ink">
          <strong className="text-caption">{uiText('officialHermesBoard')}</strong>
          <button
            type="button"
            aria-label={uiText('closeBoard')}
            onClick={onClose}
            className="grid size-7 place-items-center rounded hover:bg-oxlyc-ink-05"
          >
            <IconX size={18} />
          </button>
        </header>
        {error ? (
          <div role="alert" className="p-3 text-workbench-danger">
            {error}
          </div>
        ) : null}
        <div className="relative min-h-0 flex-1">
          {board ? (
            <iframe
              ref={frame}
              title={uiText('officialHermesTaskBoard')}
              src={`oxlyc-local://hermes/index.html?embed=kanban&board=${encodeURIComponent(board)}`}
              className="h-full w-full border-0"
            />
          ) : null}
          {!ready && !error ? (
            <div className="absolute inset-0 grid place-items-center bg-oxlyc-paper text-oxlyc-ink-60">
              {uiText('loadingTheOfficialBoard')}</div>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  )
}
