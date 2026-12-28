import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { blockingIssue } from './blockingIssue'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { IconMovie, IconPhoto, IconPencil } from '@tabler/icons-react'
import { BlockingShotPicture, type ShotPictureProps } from './BlockingShotPicture'
import { videoScene } from '../../../electron/shared/drama/sceneCanvasLinks'
import { getDesktopBridge } from '../../desktop/bridge'
import { emptyBlockingFrame, resolveBlockingColors, type BlockingFrame, type SceneBlockingRecord, type SceneBlockingSnapshot, type SceneBlockingSave } from '../../../electron/shared/sceneBlocking'
import { blockingShotKeys, canvasShotUsage } from '../../../electron/shared/blockingShot'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { isVideoLikeGenerationNodeKind } from '../generationCanvas/model/generationNodeKinds'
import { getLibrarySession } from './librarySession'
import { BlockingBoard, type CastMember } from './BlockingBoard'
import { makeBlockingPng } from './blockingDiagram'
import type { BlockingEntryScope } from './SceneBlockingEntry'
import { SceneBlockingGeneration } from './SceneBlockingGeneration'
import { SceneBlockingVideoText } from './SceneBlockingVideoText'

type Slot = 'A' | 'B'
type Edit = Pick<SceneBlockingRecord, 'movement' | 'A' | 'B' | 'bindings' | 'shotPositions'>
const pages = [
  { id: 'shots', label: 'runtime.sceneBlocking.shotBlocking', icon: IconMovie },
  { id: 'scene', label: 'runtime.sceneBlocking.currentDiagrams', icon: IconPhoto },
  { id: 'manual', label: 'runtime.sceneBlocking.manualAndImport', icon: IconPencil },
] as const
type Props = BlockingEntryScope & Pick<ShotPictureProps, 'onDrawShot'> & { ownerDocument: Document; openLibrary(): void }
// Stable canvas titles are stored in the project. Translate only the editor labels.
const nodeTitles = { A: 'A · 起始站位', B: 'B · 调度后' }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')

function asDataUrl(blob: Blob): Promise<string> {
  if (blob.size > 32 * 1024 * 1024) return Promise.reject(new Error(i18n.t('runtime.sceneBlocking.fileLimit')))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(i18n.t('runtime.sceneBlocking.readImageFailed')))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(blob)
  })
}

function framePatch(frame: BlockingFrame) {
  return { prompt: frame.prompt, description: frame.description, actors: frame.actors, anchors: frame.anchors }
}

function cacheKey(projectId: string, sceneId: string) {
  return 'dopi.sceneBlocking.draft:' + JSON.stringify([projectId, sceneId])
}

export default function SceneBlockingEditor({ projectId, canvasId, sceneId, sceneName, nodeId, phase, ownerDocument, openLibrary, onDrawShot }: Props) {
  const { t } = useTranslation()
  const labels = { A: t('runtime.sceneBlocking.initialA'), B: t('runtime.sceneBlocking.movedB') }
  const api = getDesktopBridge()?.sceneBlocking
  const generation = getDesktopBridge()?.blockingGeneration
  const [snapshot, setSnapshot] = useState<SceneBlockingSnapshot>()
  const [draft, setDraft] = useState<Edit>()
  const colors = React.useMemo(() => resolveBlockingColors(snapshot?.colors || {}, draft ? [...draft.A.actors, ...draft.B.actors].map(a => a.id) : []), [snapshot?.colors, draft])
  const [slot, setSlot] = useState<Slot>(phase || 'A')
  const [page, setPage] = useState<typeof pages[number]['id']>(nodeId ? 'shots' : phase ? 'manual' : 'scene')
  const [frameRequest, setFrameRequest] = useState<Slot>()
  const [cast, setCast] = useState<CastMember[]>([])
  const [scriptTitle, setScriptTitle] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [prepareError, setPrepareError] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [pick, setPick] = useState('')
  const [reload, setReload] = useState(0)
  const writing = useRef(false)
  const updateWhileWriting = useRef(false)
  const changed = useRef(false)
  const alive = useRef(true)
  const fileInput = useRef<HTMLInputElement>(null)
  const liveNodes = useGenerationCanvasStore(state => state.nodes)
  const liveEdges = useGenerationCanvasStore(state => state.edges)
  const canvases = useProjectCanvasStore(state => state.canvases)
  const activeCanvas = useProjectCanvasStore(state => state.activeCanvasId)
  const project = useProjectCanvasStore(state => state.projectId)
  const targetCanvas = snapshot?.canvasUnlinked ? undefined : snapshot?.canvasId || snapshot?.record?.canvasId || canvasId
  const targetCanvasName = project === projectId ? canvases.find(c => c.id === targetCanvas)?.name : undefined
  const nodes = React.useMemo(() => project !== projectId ? [] : activeCanvas === targetCanvas ? liveNodes : canvases.find(c => c.id === targetCanvas)?.snapshot.nodes || [],
    [project, projectId, activeCanvas, targetCanvas, liveNodes, canvases])
  const shots = React.useMemo(() => nodes.filter(n => isVideoLikeGenerationNodeKind(n.kind) && blockingShotKeys(n, [], snapshot?.sceneId || undefined).length), [nodes, snapshot?.sceneId])
  const edges = activeCanvas === targetCanvas ? liveEdges : canvases.find(c => c.id === targetCanvas)?.snapshot.edges ?? []
  const requestedShot = nodeId && project === projectId && activeCanvas === canvasId ? liveNodes.find(n => n.id === nodeId && n.kind === 'video') : undefined
  const excludedShot = !!nodeId && !shots.some(shot => shot.id === nodeId)
  const board = React.useMemo(() => {
    if (!snapshot?.sceneId || !draft) return undefined
    return { ...snapshot, record: { sceneId: snapshot.sceneId, revision: 0, ...snapshot.record, ...draft } }
  }, [snapshot, draft])
  const usageByShot = React.useMemo(() => {
    const result = new Map<string, ReturnType<typeof canvasShotUsage>>()
    if (board) for (const shot of shots) {
      result.set(shot.id, canvasShotUsage(shot, nodes, board))
    }
    return result
  }, [board, shots, nodes])
  const images = nodes.filter(n => n.result?.type === 'image' && n.result.url && !n.meta?.classificationMirrorOf)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const apply = useCallback((result: SceneBlockingSnapshot, restore: boolean) => {
    const data = result.record
    let value: Edit = { A: data?.A || emptyBlockingFrame(), B: data?.B || emptyBlockingFrame(), movement: data?.movement || '', bindings: data?.bindings || {}, shotPositions: data?.shotPositions }
    let recovered = false
    if (result.sceneId) try {
      const key = cacheKey(projectId, result.sceneId)
      if (restore) {
        const saved = JSON.parse(localStorage.getItem(key) || 'null')
        if (saved && saved.revision === (data?.revision || 0) && Array.isArray(saved.draft?.A?.actors) && Array.isArray(saved.draft?.B?.anchors)) {
          value = { ...value, ...saved.draft }; recovered = true
        }
      } else localStorage.removeItem(key)
    } catch { /* The document in the project remains authoritative. */ }
    setSnapshot(result); setDraft(value); setDirty(recovered); changed.current = recovered
    if (recovered) setNotice(i18n.t('runtime.sceneBlocking.restored'))
  }, [projectId])

  useEffect(() => {
    let active = true
    if (!api) { setError(i18n.t('runtime.sceneBlocking.openDesktop')); return }
    async function load() {
      const session = getLibrarySession(projectId)
      await session.load()
      const doc = session.snapshot().document
      const inspect = api!.inspectForEditor ?? api!.inspect
      const result = await inspect({ projectId, canvasId: canvasId || undefined, sceneId })
      if (!active) return
      const id = result.sceneId
      const members = new Map<string, CastMember>()
      for (const asset of doc?.library.assets || []) {
        if (asset.archived || asset.category !== 'character' || !asset.usages.some(u => u.sceneId === id)) continue
        const identity = asset.subjectId || asset.usages.find(u => u.sceneId === id)?.roleKey || asset.subject || asset.id
        members.set(identity, { id: identity, name: asset.subject || asset.name })
      }
      setScriptTitle(doc?.library.scenes.find(scene => scene.id === id)?.name || (sceneId === id ? sceneName : '') || '')
      setCast([...members.values()]); setError(''); apply(result, true)
    }
    void load().catch(err => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [api, projectId, canvasId, sceneId, sceneName, apply, reload])

  const autoAttempt = useRef('')
  useEffect(() => {
    const id = snapshot?.sceneId
    const record = snapshot?.record
    const needsCanvasLink = Boolean(!snapshot?.canvasUnlinked && canvasId && record && !record.canvasId)
    if (page !== 'scene' || excludedShot || !generation?.prepare || !id || dirty || snapshot.sourceIssue || drawing ||
        (!needsCanvasLink && (snapshot.readyA || record?.A.prompt.trim()) && (!record?.movement || snapshot.readyB || record.B.prompt.trim()))) return
    const key = id + ':' + (record?.revision || 0) + ':' + reload
    if (autoAttempt.current === key) return
    autoAttempt.current = key
    setPreparing(true); setPrepareError('')
    void generation.prepare({ projectId, sceneId: id, canvasId: targetCanvas }).then(result => {
      if (alive.current && !changed.current) apply(result, true)
    }).catch(err => { if (alive.current) setPrepareError(message(err)) })
      .finally(() => { if (alive.current) setPreparing(false) })
  }, [generation, snapshot, dirty, drawing, projectId, canvasId, targetCanvas, apply, reload, page, excludedShot])

  useEffect(() => {
    return api?.onChanged?.(event => {
      if (!alive.current || event.projectId !== projectId || event.sceneId !== snapshot?.sceneId) return
      if (writing.current) { updateWhileWriting.current = true; return }
      if (changed.current) setError(i18n.t('runtime.sceneBlocking.sceneUpdated'))
      else setReload(n => n + 1)
    })
  }, [api, projectId, snapshot?.sceneId])
  function edit(next: Edit) {
    setDraft(next); setDirty(true); changed.current = true; setNotice(''); setPrepareError('')
    if (snapshot?.sceneId) try {
      localStorage.setItem(cacheKey(projectId, snapshot.sceneId), JSON.stringify({ revision: snapshot.record?.revision || 0, draft: next }))
    } catch { setError(t('runtime.sceneBlocking.cacheUnavailable')) }
  }
  function patchFrame(patch: Partial<BlockingFrame>, target = slot) {
    if (!draft) return
    const other = target === 'A' ? 'B' : 'A'
    edit({ ...draft, [target]: { ...draft[target], ...patch },
      [other]: patch.anchors ? { ...draft[other], anchors: patch.anchors } : draft[other] })
  }
  async function save(image?: string, source?: SceneBlockingSave['patch']['source'], assignment?: Pick<Edit,'bindings'|'shotPositions'>, shotEndpoints?: SceneBlockingSave['patch']['shotEndpoints']) {
    if (!api || !snapshot?.sceneId || !draft) throw new Error(t('runtime.sceneBlocking.notLinked'))
    const bindings: SceneBlockingSave['patch']['bindings'] = { ...(assignment ?? draft).bindings }
    for (const key of Object.keys(snapshot.record?.bindings || {})) if (!(key in bindings)) bindings[key] = null
    const shotPositions: SceneBlockingSave['patch']['shotPositions'] = { ...(assignment ?? draft).shotPositions }
    for (const key of Object.keys(snapshot.record?.shotPositions || {})) if (!(key in shotPositions)) shotPositions[key] = null
    const result = await api.save({ projectId, sceneId: snapshot.sceneId, expectedRevision: snapshot.record?.revision || 0,
      patch: { canvasId: targetCanvas || undefined, ...(source === undefined ? {} : { source }),
        movement: draft.movement, A: framePatch(draft.A), B: framePatch(draft.B), bindings, ...(shotEndpoints && { shotEndpoints }), ...(Object.keys(shotPositions).length && { shotPositions }) },
      expectedColors: Object.fromEntries([...draft.A.actors, ...draft.B.actors].map(a => [a.id, colors[a.id]])),
      images: image ? { [slot]: image } : undefined })
    if (alive.current) {
      apply(result, false)
      setNotice(shotEndpoints && !assignment ? t('runtime.sceneBlocking.endpointsSaved')
        : assignment ? t('runtime.sceneBlocking.videoTextSaved')
        : image ? t('runtime.sceneBlocking.imageSaved', { label: labels[slot] })
        : t('runtime.sceneBlocking.draftSaved'))
    }
    return result
  }
  async function act(task: () => Promise<unknown>) {
    if (writing.current) return
    writing.current = true; setBusy(true); setError(''); setNotice('')
    try { await task() } catch (err) { if (alive.current) setError(message(err)) }
    finally {
      writing.current = false
      if (alive.current) {
        setBusy(false)
        if (updateWhileWriting.current && !changed.current) setReload(value => value + 1)
      }
      updateWhileWriting.current = false
    }
  }
  function refresh() {
    if (changed.current && !ownerDocument.defaultView?.confirm(t('runtime.sceneBlocking.reloadConfirm'))) return
    if (snapshot?.sceneId) { try { localStorage.removeItem(cacheKey(projectId, snapshot.sceneId)) } catch { /* Storage may be unavailable in this window. */ } }
    setNotice(''); setReload(n => n + 1)
  }
  if (snapshot && nodeId && (!snapshot.sceneId || excludedShot)) {
    const namedScene = requestedShot && videoScene(requestedShot)
    return <section className="blocking-empty blocking-independent-shot">
      <strong>{requestedShot?.title || t('runtime.sceneBlocking.currentShot')}</strong>
      {requestedShot ? <>
        <BlockingShotPicture shot={requestedShot} nodes={liveNodes} edges={liveEdges} onDrawShot={onDrawShot} />
        <p>{!snapshot.sceneId ? t('runtime.sceneBlocking.canvasNotLinked')
          : namedScene ? t('runtime.sceneBlocking.mismatchedVideoScene', { name: namedScene, scene: snapshot.sceneId })
          : t('runtime.sceneBlocking.mismatchedVideo', { scene: snapshot.sceneId })}
          {t('runtime.sceneBlocking.checkLink')}</p>
        <button type="button" onClick={openLibrary}>{t('runtime.sceneBlocking.openLibrary')}</button>
      </> : <p role="status">{t('runtime.sceneBlocking.videoUnavailable')}</p>}
    </section>
  }
  if (!board || !draft || !snapshot?.sceneId) return <section className="blocking-empty">
    <p role={error ? 'alert' : 'status'}>{blockingIssue(error) || (snapshot ? t('runtime.sceneBlocking.linkInLibrary') : t('runtime.sceneBlocking.loadingBlocking'))}</p>
    {error ? <button type="button" onClick={refresh}>{t('runtime.sceneBlocking.reload')}</button> : snapshot && <button type="button" onClick={openLibrary}>{t('runtime.sceneBlocking.openLibrary')}</button>}
  </section>
  const frame = draft[slot]
  const needsB = !!draft.movement.trim()
  const hasLayout = !!(frame.description.trim() || frame.actors.length || frame.anchors.length)
  const showB = slot === 'B' || needsB
  const copyA = () => edit({ ...draft, B: { ...emptyBlockingFrame(), actors: draft.A.actors.map(a => ({ ...a })), anchors: draft.A.anchors.map(a => ({ ...a })) } })
  return <fieldset disabled={busy} className="blocking-editor">
    <div className="blocking-scene-identity"><strong>{t('runtime.sceneBlocking.scriptScene', { id: snapshot.sceneId })}{scriptTitle && scriptTitle !== snapshot.sceneId ? ' · ' + scriptTitle : ''}</strong>
      {(!targetCanvas || targetCanvasName && targetCanvasName !== snapshot.sceneId) && <small>{targetCanvasName ? t('runtime.sceneBlocking.canvas') + ' ' + targetCanvasName : t('runtime.sceneBlocking.noCanvas')}</small>}</div>
    <div className="blocking-pages" role="group" aria-label={t('runtime.sceneBlocking.tools')}>
      {pages.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={page === id} onClick={() => {
        setPage(id)
        if (id !== 'shots') setFrameRequest(undefined)
      }}><Icon size={17} aria-hidden />{t(label)}</button>)}
    </div>
    {snapshot.sourceIssue && <section className="blocking-source-review" aria-label={t('runtime.sceneBlocking.scriptChanged')}>
      <p role="alert">{blockingIssue(snapshot.sourceIssue)}</p>
      <button type="button" onClick={() => void act(async () => {
        if (snapshot.currentSourceRevision) {
          await save(undefined, { ...snapshot.record?.source, revision: snapshot.currentSourceRevision })
        } else if (ownerDocument.defaultView?.confirm(t('runtime.sceneBlocking.sourceUnavailable'))) {
          await save(undefined, null)
        }
      })}>{snapshot.currentSourceRevision ? t('runtime.sceneBlocking.reviewed') : t('runtime.sceneBlocking.manualMode')}</button>
    </section>}
    <div hidden={page !== 'shots'}>
    {dirty && <p role="status">{t('runtime.sceneBlocking.saveFirst')}</p>}
    <SceneBlockingVideoText frameSlot={frameRequest} onFrameDone={() => setFrameRequest(undefined)}
      snapshot={board} usageByShot={usageByShot} nodes={nodes} edges={edges} onDrawShot={onDrawShot}
      shots={shots} nodeId={nodeId} locked={dirty || drawing || preparing} onSave={(assignment, clearedKeys) => {
        const existingKeys = clearedKeys.filter(key => snapshot.record?.shotEndpoints?.[key])
        void act(() => save(undefined, undefined, assignment, existingKeys.length ? Object.fromEntries(existingKeys.map(key => [key, null])) : undefined))
      }} onEndpoints={(patch, saved) => void act(async () => { await save(undefined, undefined, undefined, patch); saved?.() })} />
    </div>
    <div hidden={page !== 'scene'}>
    <SceneBlockingGeneration onDescription={(part, description) => patchFrame({ description }, part)} projectId={projectId} sceneId={snapshot.sceneId} draft={draft} snapshot={snapshot}
      shots={shots} usageByShot={usageByShot} dirty={dirty} preparing={preparing} prepareError={prepareError} act={act} save={() => save()}
      onDrawing={setDrawing} reload={refresh} onPrompt={(part, prompt) => patchFrame({ prompt }, part)}
      onAssignFrame={part => { setPage('shots'); setFrameRequest(part) }} />
    </div>
    <div hidden={page !== 'manual'} className="blocking-manual">
      <p>{t('runtime.sceneBlocking.manualHelp')}</p>
      <fieldset disabled={drawing || preparing} className="blocking-manual-tools">
    <div className="blocking-toolbar"><button type="button" aria-pressed={slot === 'A'} onClick={() => { setSlot('A'); setPick('') }}>{labels.A}</button>
      <button type="button" aria-pressed={slot === 'B'} onClick={() => {
        if (slot === 'A' && !draft.B.actors.length && !draft.B.prompt && !draft.B.image && !draft.B.description && draft.A.actors.length) copyA()
        setSlot('B'); setPick('')
      }}>{showB ? labels.B : t('runtime.sceneBlocking.addMovement')}</button>
      <button type="button" onClick={refresh}>{t('runtime.sceneBlocking.reload')}</button></div>
    {slot === 'B' && <label>{t('runtime.sceneBlocking.movement')}<input value={draft.movement} placeholder={t('runtime.sceneBlocking.movementExample')} maxLength={800}
      onChange={e => edit({ ...draft, movement: e.target.value })} /></label>}
    <div className="blocking-columns">
      <div><BlockingBoard key={slot} frame={frame} cast={cast} colors={colors} edit={patchFrame} />
        {slot === 'B' && <button type="button" onClick={() => {
          if ((!frame.actors.length && !frame.anchors.length && !frame.prompt && !frame.description && !frame.image) || ownerDocument.defaultView?.confirm(t('runtime.sceneBlocking.replaceLayout'))) copyA()
        }}>{t('runtime.sceneBlocking.copyA')}</button>}</div>
      <section className="blocking-details">
        <label>{t('runtime.sceneBlocking.spatialRelations')}<textarea value={frame.description} rows={3} placeholder={t('runtime.sceneBlocking.spatialExample')} onChange={e => patchFrame({ description: e.target.value })} /></label>
        {targetCanvas && frame.prompt.trim() && <button type="button" disabled={slot === 'B' && !needsB} onClick={() => void act(async () => {
          const committed = await save()
          const { handleCapabilityApply } = await import('../capability/capabilityApplyHandler')
          await handleCapabilityApply('canvas.scene', { projectId, expectedCanvasId: useProjectCanvasStore.getState().activeCanvasId, request: {
            action: 'place', scene: targetCanvas, drafts: [{ kind: 'image', key: 'blocking:' + committed.sceneId + ':' + slot,
              title: (scriptTitle || snapshot.sceneId) + ' · ' + nodeTitles[slot], prompt: frame.prompt, blocking: { sceneId: committed.sceneId, slot } }],
          } })
          if (alive.current) setNotice(t('runtime.sceneBlocking.canvasReady'))
        })}>{t('runtime.sceneBlocking.createImageNode')}</button>}
        <button type="button" disabled={(!frame.actors.length && !frame.anchors.length) || (slot === 'B' && !needsB)}
          onClick={() => void act(() => save(makeBlockingPng(ownerDocument, frame, colors)))}>{t('runtime.sceneBlocking.saveDiagram')}</button>
        {!hasLayout && <small>{t('runtime.sceneBlocking.beforeImport')}</small>}
        <button type="button" disabled={!hasLayout || (slot === 'B' && !needsB)} onClick={() => fileInput.current?.click()}>{t('runtime.sceneBlocking.importImage')}</button>
        <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (file) void act(async () => save(await asDataUrl(file)))
        }} />
        {images.length > 0 && <div className="blocking-image-pick"><label>{t('runtime.sceneBlocking.canvasImage')}<select value={pick} onChange={e => setPick(e.target.value)}>
          <option value="">{t('runtime.sceneBlocking.selectImageNode')}</option>{images.map(n => <option key={n.id} value={n.id}>{n.title || n.id}</option>)}</select></label>
          <button type="button" disabled={!pick || !hasLayout || (slot === 'B' && !needsB)} onClick={() => void act(async () => {
            const url = images.find(n => n.id === pick)?.result?.url
            if (!url) throw new Error(t('runtime.sceneBlocking.imageChanged'))
            if (url.startsWith('data:image/')) return save(url)
            if (!api || !targetCanvas || !snapshot.sceneId) throw new Error(t('runtime.sceneBlocking.linkFirst'))
            const current = await save()
            const result = await api.adoptImage({ projectId, sceneId: snapshot.sceneId, canvasId: targetCanvas, slot,
              expectedRevision: current.record!.revision, url })
            if (alive.current) { apply(result, false); setNotice(t('runtime.sceneBlocking.imageAdopted', { label: labels[slot] })) }
          })}>{t('runtime.sceneBlocking.useImage')}</button></div>}
      </section>
    </div>
      </fieldset>
    </div>
    {(error || notice || dirty) && <footer><span role={error ? 'alert' : 'status'}>{blockingIssue(error) || notice || t('runtime.sceneBlocking.savedLocally')}</span>
      {dirty && <button type="button" className="blocking-primary" disabled={drawing || preparing} onClick={() => void act(() => save())}>{t('runtime.sceneBlocking.save')}</button>}
      {error && <button type="button" onClick={refresh}>{t('runtime.sceneBlocking.reloadScene')}</button>}
    </footer>}
  </fieldset>
}
