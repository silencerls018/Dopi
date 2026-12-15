import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'
import type { HermesReadFileTextResult } from '@/global'
import { MarkdownPreview, SourceView } from '@/app/chat/right-rail/preview-file'
import { useI18n } from '@/i18n'
import { downloadGatewayMediaFile } from '@/lib/media'
import { notifyError } from '@/store/notifications'
import { $previewTarget, $previewTabs, closeRightRail, openPreview, type PreviewTarget } from '@/store/preview'

function FileContent({ target, reload }: { target: PreviewTarget; reload: number }) {
  const { t } = useI18n()
  const [state, setState] = useState<{ loading?: boolean; error?: string; text?: HermesReadFileTextResult; dataUrl?: string }>({ loading: true })
  const [source, setSource] = useState(false)
  useEffect(() => {
    let active = true
    setState({ loading: true })
    setSource(false)
    const file = target.path || target.source
    const read = target.previewKind === 'image'
      ? window.hermesDesktop.readFileDataUrl(file).then(dataUrl =>
          typeof dataUrl === 'string' ? { dataUrl } : { error: dataUrl.message || dataUrl.error })
      : window.hermesDesktop.readFileText(file).then(text =>
          'error' in text ? { error: text.message || text.error } : { text })
    void read.then(value => { if (active) setState(value) }).catch(error => {
      if (active) setState({ error: error instanceof Error ? error.message : String(error) })
    })
    return () => { active = false }
  }, [target, reload])
  if (state.loading) return <div role="status" className="p-4 text-sm text-muted-foreground">{t.preview.loading}</div>
  if (state.error) return <div role="alert" className="p-4 text-sm">{t.preview.unavailable}: {state.error}</div>
  if (state.dataUrl) return <div className="flex h-full items-center justify-center overflow-auto p-4"><img alt={target.label} src={state.dataUrl} className="max-h-full max-w-full object-contain" /></div>
  if (state.text?.binary) return <div className="p-4 text-sm text-muted-foreground">{t.preview.noInlineTitle}. {t.preview.noInlineBody(target.mimeType || '')}</div>
  const text = state.text?.text || ''
  const markdown = (state.text?.language || target.language) === 'markdown'
  return <div className="flex h-full min-h-0 flex-col">
    {markdown ? <div className="flex gap-3 border-b px-3 py-2 text-xs"><button type="button" aria-pressed={!source} onClick={() => setSource(false)}>{t.preview.renderedPreview}</button><button type="button" aria-pressed={source} onClick={() => setSource(true)}>{t.preview.source}</button></div> : null}
    {state.text?.truncated ? <div className="border-b px-3 py-2 text-xs text-muted-foreground">{t.preview.truncated}</div> : null}
    <div className="min-h-0 flex-1 overflow-auto">{markdown && !source ? <MarkdownPreview text={text} /> : <SourceView filePath={target.path} language={state.text?.language || target.language || 'text'} text={text} />}</div>
  </div>
}

/** Mount the upstream preview store's visible consumer beside both private and group chats. */
export function EmbeddedFilePreview() {
  const { t } = useI18n()
  const target = useStore($previewTarget)
  const tabs = useStore($previewTabs)
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  if (!target) return null
  const download = async () => {
    setSaving(true)
    try { await downloadGatewayMediaFile(target.path || target.source) }
    catch (error) { notifyError(error, t.fileMenu.downloadFailed) }
    finally { setSaving(false) }
  }
  return <aside aria-label={t.preview.tab} data-oxlyc-file-preview className="absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col border-l bg-background md:static md:w-[45%] md:min-w-80">
    <div className="flex items-center gap-2 border-b px-3 py-2 text-xs">
      <span className="min-w-0 flex-1 truncate" title={target.path || target.source}>{target.label}</span>
      {target.kind === 'file' ? <button type="button" disabled={saving} onClick={() => void download()}>{t.fileMenu.download}</button> : null}
      <button type="button" aria-label={t.common.refresh} onClick={() => setReload(value => value + 1)}>{t.common.refresh}</button>
      <button type="button" aria-label={t.preview.closePane} onClick={closeRightRail}>{t.common.close}</button>
    </div>
    {tabs.length > 1 ? <div className="flex shrink-0 gap-2 overflow-x-auto border-b px-3 py-2 text-xs">{tabs.map(tab => <button type="button" className="max-w-48 shrink-0 truncate" key={tab.id} aria-pressed={tab.target.url === target.url} onClick={() => openPreview(tab.target)}>{tab.target.label}</button>)}</div> : null}
    <div className="min-h-0 flex-1">{target.kind === 'file' ? <FileContent key={target.url} target={target} reload={reload} /> : <div className="p-4 text-sm"><button type="button" onClick={() => void window.hermesDesktop.openExternal(target.url)}>{t.preview.openInBrowser}</button></div>}</div>
  </aside>
}
