import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconSparkles } from '@tabler/icons-react'
import { DesignModal, OxlycSelect, WorkbenchButton } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import type { ScriptScene } from './scriptOutline'
import type { WorkbenchDocument } from '../workbenchTypes'
import { isCreationProjectReady } from './creationBackgroundTurn'
import { reviewSource, sceneReviewPrompt, parseSceneSuggestions, type SceneSuggestion } from './sceneSuggestions'
import { modelId, runScriptText } from './writer/writerTask'
import { useWriterModels } from './writer/useWriterModels'
import { writerStrings } from './writer/writerStrings'
import './sceneReview.css'

type Props = {
  projectId: string
  document: WorkbenchDocument
  scene: ScriptScene | null
  scenes: ScriptScene[]
  text: string
  onApply: (lines: number[]) => boolean
  onClose: () => void
}

export function SceneReviewModal(props: Props) {
  const { t, i18n } = useTranslation()
  const writer = writerStrings[i18n.resolvedLanguage === 'en' ? 'en' : 'zh']
  const { models, preferred, loading, error: catalogError } = useWriterModels()
  const [snapshot] = React.useState(props)
  const { scene, text, scenes, document: original, projectId } = snapshot
  const source = React.useMemo(() => reviewSource(text, scene, scenes, original.sceneBreaks), [text, scene, scenes, original])
  const [choice, choose] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [results, setResults] = React.useState<SceneSuggestion[]>()
  const [selected, select] = React.useState<number[]>([])
  const task = React.useRef<AbortController | undefined>(undefined)
  const model = models.find(row => modelId(row) === (choice || preferred)) ?? (!choice && models.length === 1 ? models[0] : undefined)
  const stale = props.document !== original || props.scene?.id !== scene?.id
  const ready = () => !stale && isCreationProjectReady(projectId) && useWorkbenchStore.getState().workbenchDocument === original
  const allowed = !source.tooLong && source.rows.some(row => row.eligible)
  const stop = () => { task.current?.abort(); task.current = undefined }
  React.useEffect(() => () => stop(), [])
  const close = () => { stop(); props.onClose() }
  const review = async () => {
    if (!model || !allowed || task.current) return
    if (!ready()) return setError(writer.stale)
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setError('')
    try {
      const response = await runScriptText({ projectId, model, signal: controller.signal, prompt: sceneReviewPrompt(source) })
      if (controller.signal.aborted) return
      if (!ready()) return setError(writer.stale)
      const cuts = parseSceneSuggestions(response, source)
      if (!cuts) return setError(t('creationAi.review.invalid'))
      setResults(cuts)
      select(cuts.map(row => row.line))
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : writer.failed)
    } finally {
      if (task.current === controller) { task.current = undefined; setBusy(false) }
    }
  }
  return <DesignModal opened onClose={close} size={535} centered title={t('creationAi.review.title')}>
    <div className="creation-review">
      <div className="creation-review-label">
        <strong>{scene?.title ?? t('creationAi.studio.full')}</strong>
        <span>{t('creationAi.studio.words', { count: source.original.length })}</span>
      </div>
      {stale ? <p role="alert">{writer.stale}</p> : results ? <>
        <p>{t(results.length ? 'creationAi.review.confirm' : 'creationAi.review.unchanged')}</p>
        {results.length > 0 && <div className="creation-review-list">{results.map(item => <label key={item.line}>
          <input type="checkbox" checked={selected.includes(item.line)} onChange={event => select(event.target.checked
            ? [...selected, item.line] : selected.filter(line => item.line !== line))} />
          <span><small>{t('creationAi.studio.inference.' + item.reason)} · {t('creationAi.studio.sourceLine', { line: item.line + 1 })}</small>
            <span>{item.previous}</span><strong><IconChevronDown size={14}/>{item.opening}</strong></span>
        </label>)}</div>}
      </> : <>
        <div className="creation-review-excerpt">{source.original}</div>
        {!allowed ? <p>{t(source.tooLong ? 'creationAi.review.long' : 'creationAi.review.short')}</p>
          : loading ? <p>{writer.loading}</p> : catalogError ? <p role="alert">{catalogError}</p>
          : !models.length ? <p>{t('creationAi.review.offline')}</p> : <>
            <p>{t('creationAi.review.disclosure')}</p>
            <OxlycSelect value={model ? modelId(model) : ''} onChange={choose} disabled={busy} searchable
              ariaLabel={writer.chooseModel} placeholder={writer.chooseModel}
              options={models.map(row => ({ value: modelId(row), label: row.label }))} />
          </>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="creation-review-buttons">
        <WorkbenchButton onClick={close}>{busy ? writer.stop : t('common.cancel')}</WorkbenchButton>
        {!stale && (results ? selected.length > 0 && <WorkbenchButton variant="primary" onClick={() => {
          if (!ready() || !props.onApply(selected)) return setError(writer.stale)
          close()
        }}>{t('creationAi.review.apply', { count: selected.length })}</WorkbenchButton> : allowed && !loading && !catalogError &&
          (models.length ? <WorkbenchButton variant="primary" disabled={!model || busy} onClick={() => void review()}>
            <IconSparkles size={16}/>{t(busy ? 'creationAi.review.pending' : 'creationAi.review.submit')}
          </WorkbenchButton> : <WorkbenchButton onClick={() => {
            close(); window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog'))
          }}>{writer.config}</WorkbenchButton>))}
      </div>
    </div>
  </DesignModal>
}
