import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { IconChevronLeft, IconChevronRight, IconCircleCheck, IconMovie, IconPlus, IconTable, IconBox, IconBuildingSkyscraper, IconUser } from '@tabler/icons-react'
import { dramaCardImage } from '../../../electron/shared/drama/imageVersions'
import { useProjectCanvasStore, switchProjectCanvas } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../generationCanvas/agent/canvasChatReferences'
import { openSceneVideoReview } from '../production/sceneVideoReview'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import { assetText } from './assetText'
import { canReviewDramaImages } from './generation'
import { useMissingImages } from './useMissingImages'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { SceneCanvasLink } from './SceneCanvasLink'
import { sceneLabel } from './manualSceneChoice'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'
import { SceneProductionShots } from './SceneProductionShots'
import { SceneBlockingEntry } from './SceneBlockingEntry'
import './sceneProduction.css'

const assetIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }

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
  const { t } = useTranslation()
  const [section, setSection] = useState<'assets' | 'shots'>('shots')
  const state = useProjectCanvasStore()
  const projectId = session.projectId
  const missingImages = useMissingImages(session, doc)
  const canvasId = state.projectId === projectId
    ? linkKnownCanvases(doc.library.scenes, state.canvases, doc.sceneCanvases)[sceneId] || '' : ''
  const scene = doc.library.scenes.find(s => s.id === sceneId)
  if (!scene) return <p className="drama-empty">{t('runtime.sceneProduction.noScenes')}</p>

  const ready = assets.filter(a => doc.generation[a.id]?.selected?.url)
  const missing = assets.filter(missingImages.includes)
  const drafts = assets.filter(a => doc.candidateReviewChoices?.[a.id])
  const candidates = assets.some(a => canReviewDramaImages(doc.generation[a.id]))
  const openCanvas = (nodeId?: string) => {
    if (useProjectCanvasStore.getState().projectId !== projectId || !switchProjectCanvas(canvasId)) {
      notify(t('runtime.sceneProduction.reselectCanvas'))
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
      notify(t('runtime.sceneProduction.linkBeforeReview'))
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
    const generate = missingImages.includes(asset)
    const Icon = assetIcons[asset.category]
    const variant = asset.variant || assetText(categoryNames[asset.category])
    const stateLabel = status === 'idle' ? t('runtime.sceneProduction.pendingAsset') : assetText(boardStatusNames[status])
    return <li key={asset.id}>
      <button type="button" className="scene-asset-image" aria-label={t('runtime.sceneProduction.view') + ' ' + asset.name} onClick={() => onInspect(asset.id)}>
        <span className="scene-asset-thumb" data-category={asset.category}
          data-drama-preview-src={image?.url} data-drama-preview-label={asset.name} data-drama-preview-asset={asset.id}>
          {image ? <img src={image.url} alt="" loading="lazy"/> : <Icon size={19} aria-hidden="true"/>}
        </span>
        <span className="scene-asset-name">
          <strong title={asset.name}>{asset.name}</strong>
          <small title={variant + ' · ' + stateLabel}><span>{variant}</span> · {stateLabel}</small>
        </span>
      </button>
      {review || generate || status === 'recoverable'
        ? <button type="button" onClick={() => review ? onReviewAsset(asset.id) : generate ? onGenerate([asset.id]) : onInspect(asset.id)}>
          {review ? t('runtime.sceneProduction.pickImage') : generate ? status === 'failed' ? t('runtime.sceneProduction.retry') : t('runtime.sceneProduction.generate') : t('runtime.sceneProduction.recover')}
        </button>
        : record?.selected?.url && <IconCircleCheck className="scene-ready" size={16} aria-hidden="true" />}
    </li>
  }
  return <section className="drama-scene-production" aria-label={t('runtime.sceneProduction.byScene')}>
    <div className="scene-production-toolbar">
      <div className="scene-production-picker">
        <select aria-label={t('runtime.sceneProduction.productionScene')} value={sceneId} onChange={e => onScene(e.target.value)}>
          {doc.library.scenes.map(s => <option value={s.id} key={s.id}>{sceneLabel(s)}</option>)}
        </select>
        {doc.library.scenes.length > 1 && <>
          <button type="button" aria-label={t('runtime.sceneProduction.previousScene')} title={t('runtime.sceneProduction.previousScene')} disabled={!sceneIndex}
            onClick={() => onScene(doc.library.scenes[sceneIndex - 1].id)}><IconChevronLeft size={16} /></button>
          <button type="button" aria-label={t('runtime.sceneProduction.nextScene')} title={t('runtime.sceneProduction.nextScene')} disabled={sceneIndex === doc.library.scenes.length - 1}
            onClick={() => onScene(doc.library.scenes[sceneIndex + 1].id)}><IconChevronRight size={16} /></button>
        </>}
      </div>
      <div className="scene-production-tools">
        <button type="button" aria-label={t('runtime.sceneProduction.viewSummary')} onClick={() => onReport(sceneId)}><IconTable size={16} aria-hidden="true" />{t('runtime.sceneProduction.overview')}</button>
        <SceneBlockingEntry key={projectId + ':' + sceneId} projectId={projectId} sceneId={sceneId} canvasId={canvasId}
          sceneName={scene.name} enterCanvas={enterCanvas} />
        {canvasId && <div className="scene-production-canvas">
          <SceneCanvasLink allowCreate doc={doc} session={session} scene={sceneId} onScene={onScene} close={enterCanvas} notify={notify}/>
        </div>}
      </div>
    </div>
    <div role="group" aria-label={t('runtime.sceneProduction.workspace')} className="scene-production-modes">
      <button type="button" aria-pressed={section === 'assets'} onClick={() => setSection('assets')}>{t('runtime.sceneProduction.assetsCount')} {assets.length}</button>
      <button type="button" aria-pressed={section === 'shots'} onClick={() => setSection('shots')}>{t('runtime.sceneProduction.shots')}</button>
    </div>
    <div className="scene-production-columns" data-section={section}>
      <section className="scene-production-assets" aria-label={t('runtime.sceneProduction.assets')}>
        <header><h2>{t('runtime.sceneProduction.assets')} <small>{assets.length}</small></h2>
          <button type="button" onClick={onAdd}><IconPlus size={15} aria-hidden="true" />{t('runtime.sceneProduction.addAsset')}</button>
          <button type="button" onClick={onSupplement}>{t('runtime.sceneProduction.supplement')}</button></header>
        {assets.length > 0 && <>
          <div className="scene-ready-count">{t('runtime.sceneProduction.final')} <span><b>{ready.length}</b> / {assets.length}</span></div>
          <progress aria-label={t('runtime.sceneProduction.finalProgress')} value={ready.length} max={assets.length} />
        </>}
        {(candidates || drafts.length > 0) && <button type="button" onClick={() => onReviewAsset()}>
          {drafts.length ? t('runtime.sceneProduction.resumeSelection', { count: drafts.length }) : t('runtime.sceneProduction.reviewFinals')}
        </button>}
        {missing.length > 1 && <button type="button" className="scene-prepare-assets" onClick={() => onGenerate(missing.map(a => a.id))}>{t('runtime.sceneProduction.generateMissing', { count: missing.length })}</button>}
        {assets.length === 0 && <p>{t('runtime.sceneProduction.emptyAssets')}</p>}
        <div key={sceneId} className="scene-asset-list">
          {pending.length > 0 && <><h3>{t('runtime.sceneProduction.notFinal')} {pending.length}</h3><ul>{pending.map(renderAsset)}</ul></>}
          {ready.length > 0 && <><h3>{t('runtime.sceneProduction.finalCount')} {ready.length}</h3><ul>{ready.map(renderAsset)}</ul></>}
        </div>
      </section>
      <div className="scene-production-work">
        {canvasId ? <SceneProductionShots key={sceneId + ':' + canvasId} projectId={projectId} canvasId={canvasId} doc={doc} sceneId={sceneId}
          onInspect={onInspect} onGenerate={id => onGenerate([id])} onReviewAsset={onReviewAsset} onOpenShot={openCanvas}
          onOpenVideo={openVideo} onOpenCanvas={() => openCanvas()} /> :
          <section className="scene-shot-empty">
            <IconMovie size={30} aria-hidden="true" />
            <h3>{t('runtime.sceneProduction.noLinkedCanvas')}</h3>
            <p>{t('runtime.sceneProduction.linkCanvasHelp')}</p>
            <div className="scene-production-canvas">
              <SceneCanvasLink allowCreate doc={doc} session={session} scene={sceneId} onScene={onScene} close={enterCanvas} notify={notify}/>
            </div>
          </section>}
      </div>
    </div>
  </section>
}
