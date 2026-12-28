import { assetText } from './assetText'
import React from 'react'
import { useOxlycColorScheme } from '../../theme/colorScheme'
import type { LibraryDocument } from './librarySession'
import { exportDramaLibrary } from './persistence'
import { originalAssetStates, originalReportDocument } from './OriginalReportDocument'

type Props = {
  projectId: string
  html: string
  doc: LibraryDocument
  sceneId?: string
  sceneJump?: number
  onLocate: (id: string) => void
  onSupplement: (id: string) => void
  onFilterScene: (id: string) => void
  onProduceScene?: (id: string) => void
  onGenerateMissing: (id: string) => void
  close: () => void
  notify: (message: string) => void
}

export function OriginalReport(props: Props) {
  const { doc, html, projectId, sceneId, sceneJump } = props
  const frame = React.useRef<HTMLIFrameElement>(null)
  const { colorScheme } = useOxlycColorScheme()
  const live = React.useRef({ ...props, colorScheme })
  live.current = { ...props, colorScheme }
  const [exporting, setExporting] = React.useState(false)
  // In a popup this React portal runs in the opener. Reply on the reader's own port
  // so that the sandbox needn't accept window messages from the opener.
  const updates = React.useRef<MessagePort | null>(null)
  const report = React.useMemo(() => ({ projectId, html, channel: crypto.randomUUID() }), [projectId, html])
  const { channel } = report
  const identifiers = JSON.stringify([
    doc.library.assets.map((a) => [a.id, a.category, a.archived, a.canonicalName, a.sourceName, a.propProduction]),
    doc.library.identityRules, doc.library.supplements,
    doc.library.scenes.map((s) => s.manual ? [s.id, s.name] : s.id),
  ])
  const source = React.useMemo(() => {
    try {
      return { html: originalReportDocument({ ...report, doc: live.current.doc }) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
    // Rebuild the original numbering map only for structural edits. Updates to images and status preserve the reading position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, identifiers])
  const post = React.useCallback(
    (message: Record<string, unknown>) => {
      updates.current?.postMessage({ channel, ...message })
    },
    [channel],
  )

  React.useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        event.origin !== 'null' ||
        event.data?.channel !== channel
      )
        return
      const p = live.current
      const { action, value } = event.data
      if (action === 'ready' && event.ports[0]) {
        updates.current?.close()
        updates.current = event.ports[0]
        post({ type: 'theme', scheme: p.colorScheme })
        post({ type: 'assets', assets: originalAssetStates(p.doc, p.projectId) })
        if (p.sceneId) post({ type: 'scene', id: p.sceneId })
        return
      }
      if (action === 'close') {
        p.close()
        return
      }
      if (typeof value !== 'string') return
      if (action === 'locate' && p.doc.library.assets.some((a) => !a.archived && a.id === value)) p.onLocate(value)
      if (p.doc.library.scenes.some((s) => s.id === value)) {
        if (action === 'supplement') p.onSupplement(value)
        if (action === 'filter') p.onFilterScene(value)
        if (action === 'produce') p.onProduceScene?.(value)
        if (action === 'generate') p.onGenerateMissing(value)
      }
    }
    const host = frame.current?.ownerDocument.defaultView
    host?.addEventListener('message', receive)
    return () => {
      host?.removeEventListener('message', receive)
      updates.current?.close()
      updates.current = null
    }
  }, [channel, post, source])
  React.useEffect(() => {
    post({ type: 'theme', scheme: colorScheme })
  }, [colorScheme, post])
  React.useEffect(() => {
    if (updates.current) post({ type: 'assets', assets: originalAssetStates(doc, projectId) })
  }, [doc, projectId, post])
  React.useEffect(() => {
    if (sceneId) post({ type: 'scene', id: sceneId })
  }, [sceneId, sceneJump, post])
  const save = async () => {
    setExporting(true)
    try {
      const report = originalReportDocument({ html, doc, projectId })
      const result = await exportDramaLibrary(projectId, doc.library.title + ' · 原版总表.html', report)
      if (!result.canceled) props.notify(assetText('已导出含定稿图片的原版离线总表。'))
    } catch (error) {
      props.notify(error instanceof Error ? error.message : String(error))
    } finally {
      setExporting(false)
    }
  }
  return (
    <section className="drama-original" aria-label={assetText('原版全剧总表')}>
      <header>
        <strong>{doc.library.title} {assetText('· 原版总表')}</strong>
        <div>
          <button type="button" disabled={exporting || !!source.error} onClick={() => void save()}>
            {exporting ? assetText('正在导出…') : assetText('导出离线 HTML')}
          </button>
          <button type="button" onClick={props.close}>
            {assetText('返回资产库')}
          </button>
        </div>
      </header>
      {source.error ? (
        <p role="alert">{source.error}</p>
      ) : (
        <iframe
          title={assetText('原版全剧总表阅读器')}
          ref={frame}
          sandbox="allow-scripts allow-modals"
          referrerPolicy="no-referrer"
          srcDoc={source.html}
        />
      )}
    </section>
  )
}
