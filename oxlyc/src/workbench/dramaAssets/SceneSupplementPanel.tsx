import { useTranslation } from 'react-i18next'
import { assetText } from './assetText'
import { useEffect, useMemo, useRef, useState } from 'react'
import { matchingSceneAsset, type MissingAsset } from '../../../electron/shared/drama/sceneSupplements'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from '../creation/creationAiModes'
import { categoryNames } from './librarySession'
import { sceneLabel } from './manualSceneChoice'
import type { DramaAssetCategory, DramaLibrary } from './model'
import { DramaExecutionPicker } from './DramaExecutionPicker'
import { canvasExecutionChoice, type DramaExecutionSelection } from './dramaExecutionSelection'
import { reviewSceneAssets, sourceForScene } from './sceneAssetReview'
import './sceneSupplement.css'

type Props = {
  projectId: string; library: DramaLibrary; initialScene?: string; raw?: Record<string, unknown>; script?: string
  execution?: DramaExecutionSelection | null
  apply: (sceneId: string, items: MissingAsset[]) => Promise<void>; close: () => void
}

export function SceneSupplementPanel(props: Props) {
  const { t } = useTranslation()
  const [id, setId] = useState(props.initialScene || props.library.scenes[0]?.id || '')
  return <section className="drama-sheet drama-supplement" aria-label={t('runtime.sceneProduction.supplementTitle')}>
    <header><h2>{t('runtime.sceneProduction.supplementTitle')}</h2><button onClick={props.close}>{t('runtime.sceneBlocking.close')}</button></header>
    <label>{t('runtime.sceneProduction.appearsIn')}<select value={id} onChange={e => setId(e.target.value)}>
      {props.library.scenes.map(s => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
    </select></label>
    {id ? <SceneForm key={JSON.stringify([props.projectId, id])} {...props} sceneId={id} /> : <p>{t('runtime.sceneProduction.noCandidateScenes')}</p>}
  </section>
}

function SceneForm({ projectId, sceneId, library, script, raw, apply, execution, close }: Props & { sceneId: string }) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'manual' | 'review'>('manual')
  const [category, setCategory] = useState<DramaAssetCategory>('prop')
  const [name, setName] = useState('')
  const [editedText, setText] = useState<string>()
  const source = useMemo(() => {
    if (script?.trim()) return sourceForScene(library, sceneId, script, raw)
    const projectText = useProjectCanvasStore.getState().projectId === projectId
      ? extractWorkbenchDocumentText(useWorkbenchStore.getState().workbenchDocument) : ''
    return sourceForScene(library, sceneId, projectText, raw, true)
  }, [library, projectId, raw, sceneId, script])
  const text = editedText ?? source
  const canvasId = useProjectCanvasStore(s => s.activeCanvasId)
  const { preferences } = useCanvasAssistantPreferences(projectId, canvasId)
  const [picked, setPicked] = useState<DramaExecutionSelection | null>(execution ?? canvasExecutionChoice(preferences))
  const [available, setAvailable] = useState(false)
  const [result, setResult] = useState<Awaited<ReturnType<typeof reviewSceneAssets>>>()
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController>(undefined)
  useEffect(() => () => controller.current?.abort(), [])
  const work = async (action: (signal: AbortSignal) => Promise<void>) => {
    if (controller.current) return
    const run = new AbortController()
    controller.current = run
    setError(''); setBusy(true)
    try { await action(run.signal) }
    catch (e) { if (!run.signal.aborted) setError(e instanceof Error ? e.message : String(e)) }
    finally { controller.current = undefined; if (!run.signal.aborted) { setStatus(''); setBusy(false) } }
  }
  function save(items: MissingAsset[]) {
    void work(async signal => {
      if (items.every(i => matchingSceneAsset(library, i)?.usages.some(u => u.sceneId === sceneId))) throw new Error(t('runtime.sceneProduction.assetPresent'))
      await apply(sceneId, items)
      if (!signal.aborted) close()
    })
  }
  return <>
    <div className="drama-segments" role="group" aria-label={t('runtime.sceneProduction.supplementMethod')}>
      <button aria-pressed={mode === 'manual'} disabled={busy} onClick={() => { setMode('manual'); setError('') }}>{t('runtime.sceneProduction.manualAdd')}</button>
      <button aria-pressed={mode === 'review'} disabled={busy} onClick={() => { setMode('review'); setError('') }}>{t('runtime.sceneProduction.reviewScene')}</button>
    </div>
    {mode === 'manual' ? <>
      <label>{t('runtime.sceneProduction.assetType')}<select value={category} onChange={e => setCategory(e.target.value as DramaAssetCategory)}>
        <option value="character">{t('runtime.sceneProduction.characterLook')}</option><option value="scene">{t('runtime.sceneProduction.scene')}</option><option value="prop">{t('runtime.sceneProduction.prop')}</option>
      </select></label>
      <label>{t('runtime.sceneProduction.assetName')}<input value={name} onChange={e => setName(e.target.value)} placeholder={category === 'character' ? t('runtime.sceneProduction.characterName') : t('runtime.sceneProduction.nameOrSelect')} list="drama-supplement-names" /></label>
      <datalist id="drama-supplement-names">{library.assets.filter(a => !a.archived && a.category === category).map(a => <option key={a.id} value={a.canonicalName}/>)}</datalist>
      <footer><button className="primary" disabled={busy || !name.trim()} onClick={() => save([{ category, name: name.trim() }])}>{t('runtime.sceneProduction.addToScene')}</button></footer>
    </> : <>
      <label>{t('runtime.sceneProduction.originalScript')}<textarea rows={5} value={text} disabled={busy} placeholder={t('runtime.sceneProduction.pasteScript')} onChange={e => { setText(e.target.value); setResult(undefined); setSelected(new Set()) }} /></label>
      <DramaExecutionPicker projectId={projectId} purpose="复核" preferences={preferences} value={picked} onChange={setPicked}
        disabled={busy} onAvailabilityChange={setAvailable} />
      <button disabled={busy || !text.trim() || !available || !picked} onClick={() => void work(async signal => {
        if (!picked) return
        setStatus(t('runtime.sceneProduction.checking')); setResult(undefined); setSelected(new Set())
        const next = await reviewSceneAssets({ projectId, canvasId, sceneId, text, library, execution: picked, preferences, signal,
          onStatus: s => { if (!signal.aborted) setStatus(s) } })
        if (!signal.aborted) setResult(next)
      })}>{result ? t('runtime.sceneProduction.checkAgain') : t('runtime.sceneProduction.startReview')}</button>
      {result && <div className="drama-supplement-candidates">
        <strong>{result.items.length ? t('runtime.sceneProduction.chooseAssets') : t('runtime.sceneProduction.noNewAssets')}</strong>
        {result.unverified > 0 && <small>{t('runtime.sceneProduction.unverified', { count: result.unverified })}</small>}
        {result.items.map((item, i) => <label key={i}><input type="checkbox" checked={selected.has(i)} disabled={busy}
          onChange={e => { const next = new Set(selected); if (e.target.checked) next.add(i); else next.delete(i); setSelected(next) }} />
          <span>{assetText(categoryNames[item.category])} · {item.name}<q>{item.quote}</q>{item.reason && <small>{item.reason}</small>}</span></label>)}
        {!!result.items.length && <button className="primary" disabled={busy || !selected.size} onClick={() => save(result.items.filter((_, i) => selected.has(i)))}>{t('runtime.sceneProduction.addSelected', { count: selected.size })}</button>}
      </div>}
    </>}
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
  </>
}
