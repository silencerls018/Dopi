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
  { id: 'shots', label: '镜头站位', icon: IconMovie },
  { id: 'scene', label: '本场站位图', icon: IconPhoto },
  { id: 'manual', label: '手动排位与导入', icon: IconPencil },
] as const
type Props = BlockingEntryScope & Pick<ShotPictureProps, 'onDrawShot'> & { ownerDocument: Document; openLibrary(): void }
const labels: Record<Slot, string> = { A: 'A · 起始站位', B: 'B · 调度后' }
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')

function asDataUrl(blob: Blob): Promise<string> {
  if (blob.size > 32 * 1024 * 1024) return Promise.reject(new Error('请选择 32 MB 以内的图片。'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败。'))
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
    if (recovered) setNotice('已恢复上次编辑的草稿。')
  }, [projectId])

  useEffect(() => {
    let active = true
    if (!api) { setError('请在支持站位图的 Dopi 桌面端打开。'); return }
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
      if (changed.current) setError('本场已在其他入口更新。请重新载入再修改。')
      else setReload(n => n + 1)
    })
  }, [api, projectId, snapshot?.sceneId])
  function edit(next: Edit) {
    setDraft(next); setDirty(true); changed.current = true; setNotice(''); setPrepareError('')
    if (snapshot?.sceneId) try {
      localStorage.setItem(cacheKey(projectId, snapshot.sceneId), JSON.stringify({ revision: snapshot.record?.revision || 0, draft: next }))
    } catch { setError('草稿缓存不可用，请在关闭前保存。') }
  }
  function patchFrame(patch: Partial<BlockingFrame>, target = slot) {
    if (!draft) return
    const other = target === 'A' ? 'B' : 'A'
    edit({ ...draft, [target]: { ...draft[target], ...patch },
      [other]: patch.anchors ? { ...draft[other], anchors: patch.anchors } : draft[other] })
  }
  async function save(image?: string, source?: SceneBlockingSave['patch']['source'], assignment?: Pick<Edit,'bindings'|'shotPositions'>, shotEndpoints?: SceneBlockingSave['patch']['shotEndpoints']) {
    if (!api || !snapshot?.sceneId || !draft) throw new Error('本场尚未关联。')
    const bindings: SceneBlockingSave['patch']['bindings'] = { ...(assignment ?? draft).bindings }
    for (const key of Object.keys(snapshot.record?.bindings || {})) if (!(key in bindings)) bindings[key] = null
    const shotPositions: SceneBlockingSave['patch']['shotPositions'] = { ...(assignment ?? draft).shotPositions }
    for (const key of Object.keys(snapshot.record?.shotPositions || {})) if (!(key in shotPositions)) shotPositions[key] = null
    const result = await api.save({ projectId, sceneId: snapshot.sceneId, expectedRevision: snapshot.record?.revision || 0,
      patch: { canvasId: targetCanvas || undefined, ...(source === undefined ? {} : { source }),
        movement: draft.movement, A: framePatch(draft.A), B: framePatch(draft.B), bindings, ...(shotEndpoints && { shotEndpoints }), ...(Object.keys(shotPositions).length && { shotPositions }) },
      expectedColors: Object.fromEntries([...draft.A.actors, ...draft.B.actors].map(a => [a.id, colors[a.id]])),
      images: image ? { [slot]: image } : undefined })
    if (alive.current) { apply(result, false); setNotice(shotEndpoints && !assignment ? '已保存镜头开场与结尾的站位分配。' : assignment ? '视频节点用站位文字已保存。' : image ? labels[slot] + '图已保存。' : '站位草稿已保存。') }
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
    if (changed.current && !ownerDocument.defaultView?.confirm('放弃此处未提交的修改，读取项目中最新的站位？')) return
    if (snapshot?.sceneId) { try { localStorage.removeItem(cacheKey(projectId, snapshot.sceneId)) } catch { /* Storage may be unavailable in this window. */ } }
    setNotice(''); setReload(n => n + 1)
  }
  if (snapshot && nodeId && (!snapshot.sceneId || excludedShot)) {
    const namedScene = requestedShot && videoScene(requestedShot)
    return <section className="blocking-empty blocking-independent-shot">
      <strong>{requestedShot?.title || '当前镜头'}</strong>
      {requestedShot ? <>
        <BlockingShotPicture shot={requestedShot} nodes={liveNodes} edges={liveEdges} onDrawShot={onDrawShot} />
        <p>{snapshot.sceneId ? '这条视频' + (namedScene ? '的场号为 ' + namedScene : '') + '与画布关联的第 ' + snapshot.sceneId + ' 场不匹配。' : '这张画布还没有关联剧本场次。'}
          如需共用整场站位，请在全剧资产库的「按场制作」中核对画布关联。</p>
        <button type="button" onClick={openLibrary}>打开全剧资产库</button>
      </> : <p role="status">原视频节点已不可用，请回到画布重新选择镜头。</p>}
    </section>
  }
  if (!board || !draft || !snapshot?.sceneId) return <section className="blocking-empty">
    <p role={error ? 'alert' : 'status'}>{error || (snapshot ? '此画布尚未关联剧本场次。可在全剧资产库的「按场制作」中关联。' : '正在读取本场站位…')}</p>
    {error ? <button type="button" onClick={refresh}>重新载入</button> : snapshot && <button type="button" onClick={openLibrary}>打开全剧资产库</button>}
  </section>
  const frame = draft[slot]
  const needsB = !!draft.movement.trim()
  const hasLayout = !!(frame.description.trim() || frame.actors.length || frame.anchors.length)
  const showB = slot === 'B' || needsB
  const copyA = () => edit({ ...draft, B: { ...emptyBlockingFrame(), actors: draft.A.actors.map(a => ({ ...a })), anchors: draft.A.anchors.map(a => ({ ...a })) } })
  return <fieldset disabled={busy} className="blocking-editor">
    <div className="blocking-scene-identity"><strong>剧本第 {snapshot.sceneId} 场{scriptTitle && scriptTitle !== snapshot.sceneId ? ' · ' + scriptTitle : ''}</strong>
      {(!targetCanvas || targetCanvasName && targetCanvasName !== snapshot.sceneId) && <small>{targetCanvasName ? '画布 ' + targetCanvasName : '尚未关联画布'}</small>}</div>
    <div className="blocking-pages" role="group" aria-label="站位工具">
      {pages.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={page === id} onClick={() => {
        setPage(id)
        if (id !== 'shots') setFrameRequest(undefined)
      }}><Icon size={17} aria-hidden />{label}</button>)}
    </div>
    {snapshot.sourceIssue && <section className="blocking-source-review" aria-label="剧本已变更">
      <p role="alert">{snapshot.sourceIssue}</p>
      <button type="button" onClick={() => void act(async () => {
        if (snapshot.currentSourceRevision) {
          await save(undefined, { ...snapshot.record?.source, revision: snapshot.currentSourceRevision })
        } else if (ownerDocument.defaultView?.confirm('原剧本来源已不可用。将此场切换为手动维护，保留人物与布局？')) {
          await save(undefined, null)
        }
      })}>{snapshot.currentSourceRevision ? '已核对新剧本，保存本场修改' : '切换为手动维护'}</button>
    </section>}
    <div hidden={page !== 'shots'}>
    {dirty && <p role="status">请先保存本场的修改，再给镜头分配站位。</p>}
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
      <p>添加人物和场景地标，拖动它们调整位置。也可以填写空间关系后导入已有图片。</p>
      <fieldset disabled={drawing || preparing} className="blocking-manual-tools">
    <div className="blocking-toolbar"><button type="button" aria-pressed={slot === 'A'} onClick={() => { setSlot('A'); setPick('') }}>{labels.A}</button>
      <button type="button" aria-pressed={slot === 'B'} onClick={() => {
        if (slot === 'A' && !draft.B.actors.length && !draft.B.prompt && !draft.B.image && !draft.B.description && draft.A.actors.length) copyA()
        setSlot('B'); setPick('')
      }}>{showB ? labels.B : '＋ 调度后站位'}</button>
      <button type="button" onClick={refresh}>重新载入</button></div>
    {slot === 'B' && <label>调度动作<input value={draft.movement} placeholder="例如：守门员从球门前移到通道口" maxLength={800}
      onChange={e => edit({ ...draft, movement: e.target.value })} /></label>}
    <div className="blocking-columns">
      <div><BlockingBoard key={slot} frame={frame} cast={cast} colors={colors} edit={patchFrame} />
        {slot === 'B' && <button type="button" onClick={() => {
          if ((!frame.actors.length && !frame.anchors.length && !frame.prompt && !frame.description && !frame.image) || ownerDocument.defaultView?.confirm('用起始图的人物和锚点替换此调度草稿？')) copyA()
        }}>从 A 图复制布局</button>}</div>
      <section className="blocking-details">
        <label>空间关系<textarea value={frame.description} rows={3} placeholder="面向、相对位置，以及谁挡住了谁" onChange={e => patchFrame({ description: e.target.value })} /></label>
        {targetCanvas && frame.prompt.trim() && <button type="button" disabled={slot === 'B' && !needsB} onClick={() => void act(async () => {
          const committed = await save()
          const { handleCapabilityApply } = await import('../capability/capabilityApplyHandler')
          await handleCapabilityApply('canvas.scene', { projectId, expectedCanvasId: useProjectCanvasStore.getState().activeCanvasId, request: {
            action: 'place', scene: targetCanvas, drafts: [{ kind: 'image', key: 'blocking:' + committed.sceneId + ':' + slot,
              title: (scriptTitle || snapshot.sceneId) + ' · ' + labels[slot], prompt: frame.prompt, blocking: { sceneId: committed.sceneId, slot } }],
          } })
          if (alive.current) setNotice('本场画布已就绪，可打开站位图片节点生成。')
        })}>创建站位图片节点</button>}
        <button type="button" disabled={(!frame.actors.length && !frame.anchors.length) || (slot === 'B' && !needsB)}
          onClick={() => void act(() => save(makeBlockingPng(ownerDocument, frame, colors)))}>保存手动站位图</button>
        {!hasLayout && <small>导入图片前，填写空间关系或添加人物、锚点，供本场镜头写词使用。</small>}
        <button type="button" disabled={!hasLayout || (slot === 'B' && !needsB)} onClick={() => fileInput.current?.click()}>导入已有图片</button>
        <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (file) void act(async () => save(await asDataUrl(file)))
        }} />
        {images.length > 0 && <div className="blocking-image-pick"><label>本场画布图片<select value={pick} onChange={e => setPick(e.target.value)}>
          <option value="">选择图片节点…</option>{images.map(n => <option key={n.id} value={n.id}>{n.title || n.id}</option>)}</select></label>
          <button type="button" disabled={!pick || !hasLayout || (slot === 'B' && !needsB)} onClick={() => void act(async () => {
            const url = images.find(n => n.id === pick)?.result?.url
            if (!url) throw new Error('画布图片已变化，请重新选择。')
            if (url.startsWith('data:image/')) return save(url)
            if (!api || !targetCanvas || !snapshot.sceneId) throw new Error('请先关联场次画布。')
            const current = await save()
            const result = await api.adoptImage({ projectId, sceneId: snapshot.sceneId, canvasId: targetCanvas, slot,
              expectedRevision: current.record!.revision, url })
            if (alive.current) { apply(result, false); setNotice(labels[slot] + '已采用画布图片。') }
          })}>采用此图</button></div>}
      </section>
    </div>
      </fieldset>
    </div>
    {(error || notice || dirty) && <footer><span role={error ? 'alert' : 'status'}>{error || notice || '此设备已暂存修改'}</span>
      {dirty && <button type="button" className="blocking-primary" disabled={drawing || preparing} onClick={() => void act(() => save())}>保存修改</button>}
      {error && <button type="button" onClick={refresh}>重新读取本场</button>}
    </footer>}
  </fieldset>
}
