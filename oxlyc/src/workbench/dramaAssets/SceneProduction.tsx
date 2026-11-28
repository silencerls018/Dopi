import { IconBox, IconBuildingSkyscraper, IconUser } from '@tabler/icons-react'
import { dramaCardImage } from '../../../electron/shared/drama/imageVersions'
import { useProjectCanvasStore, switchProjectCanvas } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../generationCanvas/agent/canvasChatReferences'
import { openSceneVideoReview } from '../production/sceneVideoReview'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import { canRetryDramaAsset, canReviewDramaImages, type DramaGenerationRecord } from './generation'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { linkKnownCanvases, SceneCanvasLink } from './SceneCanvasLink'
import { SceneProductionShots } from './SceneProductionShots'
import './sceneProduction.css'

const assetIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
function needsGeneration(record?: DramaGenerationRecord) {
  if (record?.selected?.url || canReviewDramaImages(record)) return false
  return !record || record.status === 'idle' || (record.status === 'failed' && canRetryDramaAsset(record))
}

export function SceneProduction({ doc, session, sceneId, assets, onScene, onReport, onInspect, onGenerate, onReviewAsset, onSupplement, enterCanvas, notify }: {
  doc: LibraryDocument
  session: LibrarySession
  sceneId: string
  assets: DramaAsset[]
  onScene: (id: string) => void
  onReport: (id: string) => void
  onInspect: (id: string) => void
  onGenerate: (ids: string[]) => void
  onReviewAsset: (id?: string) => void
  onSupplement: () => void
  enterCanvas: () => void
  notify: (message: string) => void
}) {
  const state = useProjectCanvasStore()
  const projectId = session.projectId
  const canvasId = state.projectId === projectId
    ? linkKnownCanvases(doc.library.scenes, state.canvases, doc.sceneCanvases)[sceneId] || '' : ''
  const scene = doc.library.scenes.find(s => s.id === sceneId)
  if (!scene) return <p className="drama-empty">剧本里还没有场次。可在「分析剧本」中导入带场次的剧本。</p>

  const ready = assets.filter(a => doc.generation[a.id]?.selected?.url)
  const missing = assets.filter(a => needsGeneration(doc.generation[a.id]))
  const drafts = assets.filter(a => doc.candidateReviewChoices?.[a.id])
  const candidates = assets.some(a => canReviewDramaImages(doc.generation[a.id]))
  const ordered = [...assets].sort((a, b) => Number(!!doc.generation[a.id]?.selected?.url) - Number(!!doc.generation[b.id]?.selected?.url))
  const openCanvas = (nodeId?: string) => {
    if (useProjectCanvasStore.getState().projectId !== projectId || !switchProjectCanvas(canvasId)) {
      notify('本场画布已变化，请重新选择。')
      return
    }
    if (nodeId) useGenerationCanvasStore.getState().selectNode(nodeId)
    enterCanvas()
    if (nodeId) requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, {
      detail: { kind: 'node', id: nodeId, projectId, canvasId },
    })))
  }
  const openVideo = (mode: 'review' | 'export') => {
    if (useProjectCanvasStore.getState().projectId !== projectId || !useProjectCanvasStore.getState().canvases.some(c => c.id === canvasId)) {
      notify('请先关联本场画布。')
      return
    }
    enterCanvas()
    openSceneVideoReview({ projectId, canvasId, mode })
  }
  return <section className="drama-scene-production" aria-label="按场制作">
    <div className="scene-production-toolbar">
      <label>制作场次
        <select aria-label="制作场次" value={sceneId} onChange={e => onScene(e.target.value)}>
          {doc.library.scenes.map(s => <option value={s.id} key={s.id}>{s.id} · {s.name}</option>)}
        </select>
      </label>
      <button onClick={() => onReport(sceneId)}>查看本场总表</button>
      <div className="scene-production-canvas">
        <span>场次画布</span>
        <SceneCanvasLink allowCreate doc={doc} session={session} scene={sceneId} onScene={onScene} close={enterCanvas} notify={notify}/>
      </div>
    </div>
    <div className="scene-production-columns">
      <section className="scene-production-assets" aria-label="本场素材">
        <header><div><h2>本场素材</h2><p>已定稿 {ready.length} / {assets.length}</p></div>
          <button onClick={onSupplement}>补漏</button></header>
        <progress aria-label="素材定稿进度" value={ready.length} max={Math.max(assets.length, 1)} />
        {(candidates || drafts.length > 0) && <button onClick={() => onReviewAsset()}>
          {drafts.length ? '继续挑图（已暂存 ' + drafts.length + ' 项）' : '集中挑选本场定稿图'}
        </button>}
        {missing.length > 0 && <button className="scene-prepare-assets" onClick={() => onGenerate(missing.map(a => a.id))}>生成本场缺失素材（{missing.length}）</button>}
        {assets.length === 0 && <p>本场还没有素材。可用「补漏」添加角色、场景或道具。</p>}
        <ul>{ordered.map(asset => {
          const record = doc.generation[asset.id]
          const { image, role } = dramaCardImage(record)
          const status = boardAssetStatus(asset, record, role)
          const review = !record?.selected?.url && canReviewDramaImages(record)
          const generate = needsGeneration(record)
          const Icon = assetIcons[asset.category]
          return <li key={asset.id}>
            <button className="scene-asset-image" aria-label={'查看 ' + asset.name} onClick={() => onInspect(asset.id)}
              data-drama-preview-src={image?.url} data-drama-preview-label={asset.name}>
              {image ? <img src={image.url} alt="" loading="lazy"/> : <Icon size={20} aria-hidden="true"/>}
            </button>
            <div><strong>{asset.name}</strong><small>{categoryNames[asset.category]} · {boardStatusNames[status]}</small></div>
            <button onClick={() => review ? onReviewAsset(asset.id) : generate ? onGenerate([asset.id]) : onInspect(asset.id)}>
              {review ? '挑图' : generate ? status === 'failed' ? '重试' : '生成' : status === 'recoverable' ? '找回结果' : '查看'}
            </button>
          </li>
        })}</ul>
      </section>
      <div className="scene-production-work">
        <SceneProductionShots key={sceneId} projectId={projectId} canvasId={canvasId} doc={doc} sceneId={sceneId}
          onInspect={onInspect} onGenerate={id => onGenerate([id])} onReviewAsset={onReviewAsset} onOpenShot={openCanvas} onOpenCanvas={() => openCanvas()} />
        <section className="scene-production-video" aria-label="本场视频"><div><h2>本场视频</h2>
          <p>{canvasId ? '按镜头顺序审片，导出选定的视频素材。' : '关联场次画布后可审片和导出。'}</p></div>
          <div><button disabled={!canvasId} onClick={() => openVideo('review')}>审看本场视频</button>
            <button disabled={!canvasId} onClick={() => openVideo('export')}>导出本场视频素材</button></div>
        </section>
      </div>
    </div>
  </section>
}
