import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
      if (!bridge?.exportSceneClips) throw new Error(t('runtime.sceneProduction.exportDesktop'))
      const record = await persistActiveWorkbenchProjectNow()
      if (record?.id !== request.projectId || useProjectCanvasStore.getState().projectId !== request.projectId) throw new Error(t('runtime.sceneProduction.saveScene'))
      const result = await bridge.exportSceneClips({ projectId: request.projectId, canvasId: request.canvasId,
        clips: ready.map(shot => ({ nodeId: shot.id, resultId: shot.take!.id })) })
      if (!result.canceled) setNotice(t('runtime.sceneProduction.exported', { count: result.clipCount, path: result.path }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setNotice(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, ''))
    }
    finally { exporting.current = false; setBusy(false) }
  }
  return <DesignModal opened centered size="xl" onClose={closeSceneVideoReview} closeButtonProps={{ 'aria-label': t('runtime.sceneProduction.closeReview') }}
    title={(request.mode === 'export' ? t('runtime.sceneProduction.exportClips') : t('runtime.sceneProduction.sceneReview')) + ' · ' + (scene?.name || '')}>
    <div className="scene-video-review">
      <div className="scene-video-review__screen">{current?.take
        ? <video key={current.id + ':' + current.take.id} ref={player} src={current.take.url} controls preload="metadata"
          onEnded={nextClip} onError={() => { setContinuous(false); setPlayError(t('runtime.sceneProduction.playbackFailed')) }} />
        : <span>{current ? t('runtime.sceneProduction.noTakes') : t('runtime.sceneProduction.noVideos')}</span>}</div>
      {playError && <p role="alert">{playError}</p>}
      <div className="scene-video-review__actions">
        <span>{t('runtime.sceneProduction.shotTotal', { count: ordered.length })} · {t('runtime.sceneProduction.readyTotal', { count: ready.length })}</span>
        <button type="button" disabled={!ready.length} onClick={() => {
          if (continuous) { setContinuous(false); player.current?.pause() }
          else { setFocus(ready[0].id); setContinuous(true); if (player.current) player.current.currentTime = 0 }
        }}>{continuous ? t('runtime.sceneProduction.stopSequence') : t('runtime.sceneProduction.playSequence')}</button>
        <button type="button" disabled={!ready.length || busy} onClick={() => void exportClips()}>{busy ? t('runtime.sceneProduction.exporting') : t('runtime.sceneProduction.exportZip')}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <ol className="scene-video-review__list">{ordered.map((shot, i) => <li key={shot.id} data-current={current?.id === shot.id}>
        <input type="checkbox" aria-label={t('runtime.sceneProduction.include', { name: shot.title })} disabled={busy || !shot.take} checked={!!shot.take && !edit.skipped?.includes(shot.id)}
          onChange={event => update({ ...edit, skipped: event.target.checked ? (edit.skipped || []).filter(id => id !== shot.id) : [...(edit.skipped || []), shot.id] })} />
        <button type="button" aria-pressed={current?.id === shot.id} onClick={() => { setContinuous(false); setFocus(shot.id) }}>
          {String(i + 1).padStart(2, '0')}{'\u3000'}{shot.title || t('runtime.sceneProduction.untitled')}</button>
        {shot.takes.length ? <select aria-label={t('runtime.sceneProduction.take', { name: shot.title })} value={shot.take?.id || ''} disabled={busy}
          onChange={event => { setFocus(shot.id); update({ ...edit, takes: { ...edit.takes, [shot.id]: event.target.value } }) }}>
          {!shot.take && <option value="">{t('runtime.sceneProduction.takeRemoved')}</option>}
          {shot.takes.map((take, index) => <option key={take.id} value={take.id}>{index === 0 ? t('runtime.sceneProduction.preferredTake') : t('runtime.sceneProduction.earlier', { index })}
            {take.model ? ' · ' + take.model : ''}</option>)}</select> : <span>{t('runtime.sceneBlocking.pending')}</span>}
        <button type="button" disabled={busy || !i} aria-label={t('runtime.sceneProduction.moveUp', { name: shot.title })} onClick={() => move(i, -1)}>↑</button>
        <button type="button" disabled={busy || i + 1 === ordered.length} aria-label={t('runtime.sceneProduction.moveDown', { name: shot.title })} onClick={() => move(i, 1)}>↓</button>
      </li>)}</ol>
    </div>
  </DesignModal>
}

export function SceneVideoReviewDialog({ projectId }: { projectId?: string | null }) {
  const { t } = useTranslation()
  const { request, choice } = useSceneVideoReview()
  const state = useProjectCanvasStore()
  const target = request || choice
  const valid = !!target && target.projectId === projectId && target.projectId === state.projectId
    && (!request || state.canvases.some(scene => scene.id === request.canvasId))
  React.useEffect(() => { if (target && !valid) closeSceneVideoReview() }, [target, valid])
  if (!target || !valid) return null
  if (request) return <SceneCut key={request.projectId + '/' + request.canvasId} request={request} />
  if (!choice) return null
  return <DesignModal opened centered title={t('runtime.sceneProduction.chooseReview')} onClose={closeSceneVideoReview}>
    <div className="scene-video-review__actions">{state.canvases.filter(scene => choice.canvasIds.includes(scene.id)).map(scene =>
      <button type="button" key={scene.id} onClick={() => openSceneVideoReview({ projectId: choice.projectId, canvasId: scene.id, mode: choice.mode })}>
        {scene.name}</button>)}{!choice.canvasIds.length && <span>{t('runtime.sceneProduction.noSceneCanvas')}</span>}</div>
  </DesignModal>
}
