import React from 'react'
import { DesignModal } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { closeSceneVideoReview, openSceneVideoReview, sceneReviewShots, useSceneVideoReview, type SceneVideoReviewRequest } from './sceneVideoReview'
import './sceneVideoReview.css'

type Edit = { order: string[]; takes: Record<string, string>; skipped?: string[] }
function readEdit(key: string): Edit {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (value && Array.isArray(value.order) && value.order.every((id: unknown) => typeof id === 'string') && value.takes && typeof value.takes === 'object'
      && (!value.skipped || Array.isArray(value.skipped))) return value
  } catch { /* An unedited scene uses its shot order. */ }
  return { order: [], takes: {} }
}

function SceneCut({ request }: { request: SceneVideoReviewRequest }) {
  const project = useProjectCanvasStore()
  const scene = project.canvases.find(row => row.id === request.canvasId)
  const liveNodes = useGenerationCanvasStore(s => project.activeCanvasId === request.canvasId ? s.nodes : undefined)
  const shots = React.useMemo(() => sceneReviewShots(liveNodes || scene?.snapshot.nodes || []), [liveNodes, scene?.snapshot.nodes])
  const key = 'oxlyc.scene-review.v1.' + JSON.stringify([request.projectId, request.canvasId])
  const [edit, setEdit] = React.useState<Edit>(() => readEdit(key))
  const [focus, setFocus] = React.useState('')
  const [continuous, setContinuous] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [playError, setPlayError] = React.useState('')
  const player = React.useRef<HTMLVideoElement>(null)
  const exporting = React.useRef(false)
  const ordered = React.useMemo(() => {
    const ranks = new Map(edit.order.map((id, index) => [id, index]))
    return [...shots].sort((a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)).map(shot => ({
      ...shot, take: edit.takes[shot.id] ? shot.takes.find(result => result.id === edit.takes[shot.id]) : shot.takes[0],
    }))
  }, [edit, shots])
  const ready = ordered.filter(shot => !!shot.take && !edit.skipped?.includes(shot.id))
  const current = ordered.find(shot => shot.id === focus) || ready[0] || ordered[0]
  const update = (next: Edit) => {
    setContinuous(false); setEdit(next); setNotice('')
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Retain the edit for this opening. */ }
  }
  const move = (index: number, direction: -1 | 1) => {
    const ids = ordered.map(row => row.id)
    const to = index + direction
    if (to < 0 || to >= ids.length) return
    const [moving] = ids.splice(index, 1)
    ids.splice(to, 0, moving)
    update({ ...edit, order: ids })
  }
  React.useEffect(() => {
    setPlayError('')
    if (!continuous || !player.current) return
    let active = true
    void player.current.play().catch(() => { if (active) setContinuous(false) })
    return () => { active = false }
  }, [current?.id, current?.take?.id, current?.take?.url, continuous])
  const nextClip = () => {
    if (!continuous) return
    const next = ready[ready.findIndex(shot => shot.id === current?.id) + 1]
    if (next) setFocus(next.id)
    else setContinuous(false)
  }
  const exportClips = async () => {
    if (exporting.current || !ready.length) return
    exporting.current = true; setBusy(true); setNotice('')
    try {
      const bridge = getDesktopBridge()?.productionRuns
      if (!bridge?.exportSceneClips) throw new Error('请在桌面端导出场次视频。')
      const record = await persistActiveWorkbenchProjectNow()
      if (record?.id !== request.projectId || useProjectCanvasStore.getState().projectId !== request.projectId) throw new Error('场次尚未保存，请返回项目后重试。')
      const result = await bridge.exportSceneClips({ projectId: request.projectId, canvasId: request.canvasId,
        clips: ready.map(shot => ({ nodeId: shot.id, resultId: shot.take!.id })) })
      if (!result.canceled) setNotice('已导出 ' + result.clipCount + ' 段：' + result.path)
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)) }
    finally { exporting.current = false; setBusy(false) }
  }
  return <DesignModal opened centered size="xl" onClose={closeSceneVideoReview} closeButtonProps={{ 'aria-label': '关闭审片' }}
    title={(request.mode === 'export' ? '导出场次片段' : '场次审片') + ' · ' + (scene?.name || '')}>
    <div className="scene-video-review">
      <div className="scene-video-review__screen">{current?.take
        ? <video key={current.id + ':' + current.take.id} ref={player} src={current.take.url} controls preload="metadata"
          onEnded={nextClip} onError={() => { setContinuous(false); setPlayError('这个版本无法播放，请尝试其他版本或检查素材文件。') }} />
        : <span>{current ? '此镜头尚无可播放的版本' : '此场次尚无视频镜头'}</span>}</div>
      {playError && <p role="alert">{playError}</p>}
      <div className="scene-video-review__actions">
        <span>{ordered.length} 个视频镜头 · {ready.length} 段可导出</span>
        <button type="button" disabled={!ready.length} onClick={() => {
          if (continuous) { setContinuous(false); player.current?.pause() }
          else { setFocus(ready[0].id); setContinuous(true); if (player.current) player.current.currentTime = 0 }
        }}>{continuous ? '停止顺播' : '从头顺播'}</button>
        <button type="button" disabled={!ready.length || busy} onClick={() => void exportClips()}>{busy ? '正在导出…' : '导出有结果的片段（ZIP）'}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <ol className="scene-video-review__list">{ordered.map((shot, i) => <li key={shot.id} data-current={current?.id === shot.id}>
        <input type="checkbox" aria-label={'纳入顺播和导出：' + shot.title} disabled={busy || !shot.take} checked={!!shot.take && !edit.skipped?.includes(shot.id)}
          onChange={event => update({ ...edit, skipped: event.target.checked ? (edit.skipped || []).filter(id => id !== shot.id) : [...(edit.skipped || []), shot.id] })} />
        <button type="button" aria-pressed={current?.id === shot.id} onClick={() => { setContinuous(false); setFocus(shot.id) }}>
          {String(i + 1).padStart(2, '0')}{'\u3000'}{shot.title || '未命名镜头'}</button>
        {shot.takes.length ? <select aria-label={shot.title + ' 的视频版本'} value={shot.take?.id || ''} disabled={busy}
          onChange={event => { setFocus(shot.id); update({ ...edit, takes: { ...edit.takes, [shot.id]: event.target.value } }) }}>
          {!shot.take && <option value="">原版本已移除，请重选</option>}
          {shot.takes.map((take, index) => <option key={take.id} value={take.id}>{index === 0 ? '首选可用版本' : '历史版本 ' + index}
            {take.model ? ' · ' + take.model : ''}</option>)}</select> : <span>待生成</span>}
        <button type="button" disabled={busy || !i} aria-label={'上移 ' + shot.title} onClick={() => move(i, -1)}>↑</button>
        <button type="button" disabled={busy || i + 1 === ordered.length} aria-label={'下移 ' + shot.title} onClick={() => move(i, 1)}>↓</button>
      </li>)}</ol>
    </div>
  </DesignModal>
}

export function SceneVideoReviewDialog({ projectId }: { projectId?: string | null }) {
  const { request, choice } = useSceneVideoReview()
  const state = useProjectCanvasStore()
  const target = request || choice
  const valid = !!target && target.projectId === projectId && target.projectId === state.projectId
    && (!request || state.canvases.some(scene => scene.id === request.canvasId))
  React.useEffect(() => { if (target && !valid) closeSceneVideoReview() }, [target, valid])
  if (!target || !valid) return null
  if (request) return <SceneCut key={request.projectId + '/' + request.canvasId} request={request} />
  if (!choice) return null
  return <DesignModal opened centered title="选择要审片的场次" onClose={closeSceneVideoReview}>
    <div className="scene-video-review__actions">{state.canvases.filter(scene => choice.canvasIds.includes(scene.id)).map(scene =>
      <button type="button" key={scene.id} onClick={() => openSceneVideoReview({ projectId: choice.projectId, canvasId: scene.id, mode: choice.mode })}>
        {scene.name}</button>)}{!choice.canvasIds.length && <span>此项目尚无场次画布。</span>}</div>
  </DesignModal>
}
