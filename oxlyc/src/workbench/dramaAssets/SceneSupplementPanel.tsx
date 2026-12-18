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
  const [id, setId] = useState(props.initialScene || props.library.scenes[0]?.id || '')
  return <section className="drama-sheet drama-supplement" aria-label="资产补漏">
    <header><h2>资产补漏</h2><button onClick={props.close}>关闭</button></header>
    <label>出现场次<select value={id} onChange={e => setId(e.target.value)}>
      {props.library.scenes.map(s => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
    </select></label>
    {id ? <SceneForm key={JSON.stringify([props.projectId, id])} {...props} sceneId={id} /> : <p>尚无可补录的场次。</p>}
  </section>
}

function SceneForm({ projectId, sceneId, library, script, raw, apply, execution, close }: Props & { sceneId: string }) {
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
  const controller = useRef<AbortController>()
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
      if (items.every(i => matchingSceneAsset(library, i)?.usages.some(u => u.sceneId === sceneId))) throw new Error('所选资产已登记在本场。')
      await apply(sceneId, items)
      if (!signal.aborted) close()
    })
  }
  return <>
    <div className="drama-segments" role="group" aria-label="补漏方式">
      <button aria-pressed={mode === 'manual'} disabled={busy} onClick={() => { setMode('manual'); setError('') }}>手动补资产</button>
      <button aria-pressed={mode === 'review'} disabled={busy} onClick={() => { setMode('review'); setError('') }}>复核本场</button>
    </div>
    {mode === 'manual' ? <>
      <label>资产类型<select value={category} onChange={e => setCategory(e.target.value as DramaAssetCategory)}>
        <option value="character">人物造型</option><option value="scene">场景</option><option value="prop">道具</option>
      </select></label>
      <label>资产名称<input value={name} onChange={e => setName(e.target.value)} placeholder={category === 'character' ? '角色名（造型）' : '填写名称，或选择已有资产'} list="drama-supplement-names" /></label>
      <datalist id="drama-supplement-names">{library.assets.filter(a => !a.archived && a.category === category).map(a => <option key={a.id} value={a.canonicalName}/>)}</datalist>
      <footer><button className="primary" disabled={busy || !name.trim()} onClick={() => save([{ category, name: name.trim() }])}>补入本场</button></footer>
    </> : <>
      <label>本场剧本原文<textarea rows={5} value={text} disabled={busy} placeholder="请粘贴这一场的原文" onChange={e => { setText(e.target.value); setResult(undefined); setSelected(new Set()) }} /></label>
      <DramaExecutionPicker projectId={projectId} purpose="复核" preferences={preferences} value={picked} onChange={setPicked}
        disabled={busy} onAvailabilityChange={setAvailable} />
      <button disabled={busy || !text.trim() || !available || !picked} onClick={() => void work(async signal => {
        if (!picked) return
        setStatus('正在复核本场…'); setResult(undefined); setSelected(new Set())
        const next = await reviewSceneAssets({ projectId, canvasId, sceneId, text, library, execution: picked, preferences, signal,
          onStatus: s => { if (!signal.aborted) setStatus(s) } })
        if (!signal.aborted) setResult(next)
      })}>{result ? '再次复核本场' : '开始复核'}</button>
      {result && <div className="drama-supplement-candidates">
        <strong>{result.items.length ? '选择要补入的资产' : '没有可确认的新候选'}</strong>
        {result.unverified > 0 && <small>{result.unverified} 项无法确认资产名称、类别、制作理由或本场原句，已略过。</small>}
        {result.items.map((item, i) => <label key={i}><input type="checkbox" checked={selected.has(i)} disabled={busy}
          onChange={e => { const next = new Set(selected); if (e.target.checked) next.add(i); else next.delete(i); setSelected(next) }} />
          <span>{categoryNames[item.category]} · {item.name}<q>{item.quote}</q>{item.reason && <small>{item.reason}</small>}</span></label>)}
        {!!result.items.length && <button className="primary" disabled={busy || !selected.size} onClick={() => save(result.items.filter((_, i) => selected.has(i)))}>补入所选（{selected.size}）</button>}
      </div>}
    </>}
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
  </>
}
