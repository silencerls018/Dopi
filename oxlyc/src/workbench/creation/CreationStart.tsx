import React from 'react'
import { IconClipboard, IconArrowRight, IconArrowUpRight, IconChevronLeft, IconFileText, IconLayoutGrid, IconMovie, IconPencil, IconUpload } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { isCreationProjectReady } from './creationBackgroundTurn'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { scriptTextToTiptapContent } from './scriptOutline'

export function CreationStart({ write, load, importing, onLoaded }: {
  write: () => void; load: () => void; importing: boolean; onLoaded: (focus?: boolean) => void
}) {
  const { t } = useTranslation()
  const [preview, setPreview] = React.useState(false)
  const title = t('creationAi.studio.title')
  const sample = String(t('creationAi.studio.sampleText'))
  const input = React.useRef<HTMLTextAreaElement>(null)
  const composing = React.useRef(false)
  const active = useWorkbenchStore(state => state.workspaceMode === 'creation')
  const projectId = useProjectCanvasStore(state => state.projectId)
  React.useEffect(() => {
    if (active && !preview && document.activeElement === document.body && input.current?.getClientRects().length) {
      input.current.focus({ preventScroll: true })
    }
  }, [active, preview])
  function loadText(text: string, name = '') {
    if (!text.trim() || importing || !active || !isCreationProjectReady(projectId)) return
    const state = useWorkbenchStore.getState()
    if (extractWorkbenchDocumentText(state.workbenchDocument) || state.workbenchDocument.canvasLinks?.length) return
    state.setWorkbenchDocument({ version: 1, title: name, updatedAt: Date.now(), contentJson: { type: 'doc', content: scriptTextToTiptapContent(text) } })
    onLoaded(!name)
  }
  if (preview) return <div className="creation-sample">
    <div className="creation-sample-controls">
      <WorkbenchButton onClick={() => setPreview(false)}><IconChevronLeft size={16} />{t('creationAi.studio.back')}</WorkbenchButton>
      <WorkbenchButton variant="primary" onClick={() => loadText(sample.replace(/\n\n/g, '\n'), title)}>{t('creationAi.studio.use')}<IconArrowRight size={16} /></WorkbenchButton>
    </div>
    <article>
      <div className="creation-cover"><img src="./canvas-scenes/neon-harbor.webp" alt="" /><h2>{title}</h2></div>
      {sample.split('\n\n').map((scene, i) => {
        const [heading, ...lines] = scene.split('\n')
        return <section key={i}><h3>{heading}</h3>{lines.map((line, j) => <p key={j}>{line}</p>)}</section>
      })}
    </article>
  </div>
  return <section className="creation-welcome">
    <div className="creation-welcome-body">
      <h1>{t('creationAi.studio.opening')}</h1>
      <label className="creation-paste">
        <IconClipboard size={18} aria-hidden="true" />
        <textarea rows={1} ref={input} placeholder={t('creationAi.studio.paste')} aria-label={t('creationAi.studio.paste')}
          disabled={importing} onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={event => { composing.current = false; loadText(event.currentTarget.value) }}
          onChange={event => { if (!composing.current) loadText(event.currentTarget.value) }}
          onPaste={event => {
            const plain = event.clipboardData.getData('text/plain')
            if (plain.trim()) { event.preventDefault(); loadText(plain) }
          }} />
        <span>{t('creationAi.studio.pasteHint')}</span>
      </label>
      <div className="creation-start-actions">
        <button type="button" onClick={write} disabled={importing}><IconPencil />{t('creationAi.studio.start')}</button>
        {window.oxlycDesktop?.script?.import && <button type="button" onClick={load} disabled={importing}>
          <IconUpload />{t(importing ? 'creationOutline.importing' : 'creationAi.studio.import')}</button>}
        <button type="button" onClick={() => useWorkbenchStore.getState().setWorkspaceMode('generation')} disabled={importing}>
          <IconLayoutGrid />{t('creationAi.studio.canvas')}</button>
      </div>
      <button type="button" className="creation-cover" onClick={() => setPreview(true)} disabled={importing}>
        <img src="./canvas-scenes/neon-harbor.webp" alt="" />
        <span className="creation-cover-label"><IconMovie size={15} />{t('creationAi.studio.sample')}<span>·</span>{t('creationAi.studio.scenes', { count: 3 })}</span>
        <span className="creation-cover-title">{title}</span>
        <span className="creation-read">{t('creationAi.studio.preview')}<IconArrowUpRight size={16} /></span>
      </button>
    </div>
  </section>
}

export function BlankStoryboard({ start }: { start: () => void }) {
  const { t } = useTranslation()
  return <div className="creation-board-empty">
    <IconFileText size={36} stroke={1.3} />
    <h2>{t('creationAi.studio.blankBoard')}</h2>
    <p>{t('creationAi.studio.boardHint')}</p>
    <WorkbenchButton variant="primary" onClick={start}>{t('creationAi.studio.createShot')}</WorkbenchButton>
  </div>
}
