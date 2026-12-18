import { useState } from 'react'
import { IconChevronLeft, IconChevronRight, IconCircleCheck, IconMovie, IconPlus, IconTable, IconBox, IconBuildingSkyscraper, IconUser } from '@tabler/icons-react'
import { dramaCardImage } from '../../../electron/shared/drama/imageVersions'
import { useProjectCanvasStore, switchProjectCanvas } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../generationCanvas/agent/canvasChatReferences'
import { openSceneVideoReview } from '../production/sceneVideoReview'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import { canRetryDramaAsset, canReviewDramaImages, type DramaGenerationRecord } from './generation'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { SceneCanvasLink } from './SceneCanvasLink'
import { sceneLabel } from './manualSceneChoice'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'
import { SceneProductionShots } from './SceneProductionShots'
import { SceneBlockingEntry } from './SceneBlockingEntry'
import './sceneProduction.css'

const assetIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
function needsGeneration(record?: DramaGenerationRecord) {
  if (record?.selected?.url || canReviewDramaImages(record)) return false
  return !record || record.status === 'idle' || (record.status === 'failed' && canRetryDramaAsset(record))
}

export function SceneProduction({ doc, session, sceneId, assets, onScene, onReport, onInspect, onGenerate, onReviewAsset, onSupplement, onAdd, enterCanvas, notify }: {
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
  onAdd: () => void
  enterCanvas: () => void
  notify: (message: string) => void
}) {
  const [section, setSection] = useState<'assets' | 'shots'>('shots')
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
  const sceneIndex = doc.library.scenes.indexOf(scene)
  const pending = assets.filter(a => !doc.generation[a.id]?.selected?.url)
  const renderAsset = (asset: DramaAsset) => {
    const record = doc.generation[asset.id]
    const { image, role } = dramaCardImage(record)
    const status = boardAssetStatus(asset, record, role)
    const review = !record?.selected?.url && canReviewDramaImages(record)
    const generate = needsGeneration(record)
    const Icon = assetIcons[asset.category]
    const subtitle = [asset.variant || categoryNames[asset.category], status === 'idle' ? '库内待生成' : boardStatusNames[status]].join(' · ')
    return <li key={asset.id}>
      <button type="button" className="scene-asset-image" aria-label={'查看 ' + asset.name} onClick={() => onInspect(asset.id)}>
        <span className="scene-asset-thumb" data-category={asset.category}
          data-drama-preview-src={image?.url} data-drama-preview-label={asset.name} data-drama-preview-asset={asset.id}>
          {image ? <img src={image.url} alt="" loading="lazy"/> : <Icon size={19} aria-hidden="true"/>}
        </span>
        <span className="scene-asset-name"><strong>{asset.name}</strong><small title={subtitle}>{subtitle}</small></span>
      </button>
      {review || generate || status === 'recoverable'
        ? <button type="button" onClick={() => review ? onReviewAsset(asset.id) : generate ? onGenerate([asset.id]) : onInspect(asset.id)}>
          {review ? '挑图' : generate ? status === 'failed' ? '重试' : '生成' : '找回结果'}
        </button>
        : record?.selected?.url && <IconCircleCheck className="scene-ready" size={16} aria-hidden="true" />}
    </li>
  }
  return <section className="drama-scene-production" aria-label="按场制作">
    <div className="scene-production-toolbar">
      <div className="scene-production-picker">
        <select aria-label="制作场次" value={sceneId} onChange={e => onScene(e.target.value)}>
          {doc.library.scenes.map(s => <option value={s.id} key={s.id}>{sceneLabel(s)}</option>)}
        </select>
        {doc.library.scenes.length > 1 && <>
          <button type="button" aria-label="上一场" title="上一场" disabled={!sceneIndex}
            onClick={() => onScene(doc.library.scenes[sceneIndex - 1].id)}><IconChevronLeft size={16} /></button>
          <button type="button" aria-label="下一场" title="下一场" disabled={sceneIndex === doc.library.scenes.length - 1}
            onClick={() => onScene(doc.library.scenes[sceneIndex + 1].id)}><IconChevronRight size={16} /></button>
        </>}
      </div>
      <div className="scene-production-tools">
        <button type="button" aria-label="查看本场总表" onClick={() => onReport(sceneId)}><IconTable size={16} aria-hidden="true" />本场总表</button>
        <SceneBlockingEntry key={projectId + ':' + sceneId} projectId={projectId} sceneId={sceneId} canvasId={canvasId}
          sceneName={scene.name} enterCanvas={enterCanvas} />
        {canvasId && <div className="scene-production-canvas">
          <SceneCanvasLink allowCreate doc={doc} session={session} scene={sceneId} onScene={onScene} close={enterCanvas} notify={notify}/>
        </div>}
      </div>
    </div>
    <div role="group" aria-label="本场工作区" className="scene-production-modes">
      <button type="button" aria-pressed={section === 'assets'} onClick={() => setSection('assets')}>本场素材 · {assets.length}</button>
      <button type="button" aria-pressed={section === 'shots'} onClick={() => setSection('shots')}>本场镜头</button>
    </div>
    <div className="scene-production-columns" data-section={section}>
      <section className="scene-production-assets" aria-label="本场素材">
        <header><h2>本场素材 <small>{assets.length}</small></h2>
          <button type="button" onClick={onAdd}><IconPlus size={15} aria-hidden="true" />添加资产</button>
          <button type="button" onClick={onSupplement}>补漏</button></header>
        {assets.length > 0 && <>
          <div className="scene-ready-count">已定稿 <span><b>{ready.length}</b> / {assets.length}</span></div>
          <progress aria-label="素材定稿进度" value={ready.length} max={assets.length} />
        </>}
        {(candidates || drafts.length > 0) && <button type="button" onClick={() => onReviewAsset()}>
          {drafts.length ? '继续挑图（已暂存 ' + drafts.length + ' 项）' : '集中挑选本场定稿图'}
        </button>}
        {missing.length > 1 && <button type="button" className="scene-prepare-assets" onClick={() => onGenerate(missing.map(a => a.id))}>生成本场缺失素材（{missing.length}）</button>}
        {assets.length === 0 && <p>可直接添加新资产，或用「补漏」关联库中已有的资产。</p>}
        <div key={sceneId} className="scene-asset-list">
          {pending.length > 0 && <><h3>未定稿 · {pending.length}</h3><ul>{pending.map(renderAsset)}</ul></>}
          {ready.length > 0 && <><h3>已定稿 · {ready.length}</h3><ul>{ready.map(renderAsset)}</ul></>}
        </div>
      </section>
      <div className="scene-production-work">
        {canvasId ? <SceneProductionShots key={sceneId + ':' + canvasId} projectId={projectId} canvasId={canvasId} doc={doc} sceneId={sceneId}
          onInspect={onInspect} onGenerate={id => onGenerate([id])} onReviewAsset={onReviewAsset} onOpenShot={openCanvas}
          onOpenVideo={openVideo} onOpenCanvas={() => openCanvas()} /> :
          <section className="scene-shot-empty">
            <IconMovie size={30} aria-hidden="true" />
            <h3>本场还没有关联画布</h3>
            <p>关联已有画布或新建画布后，就能核对镜头、审片和导出。</p>
            <div className="scene-production-canvas">
              <SceneCanvasLink allowCreate doc={doc} session={session} scene={sceneId} onScene={onScene} close={enterCanvas} notify={notify}/>
            </div>
          </section>}
      </div>
    </div>
  </section>
}
