import { Fragment, useMemo, useState } from 'react'
import { IconArrowUpRight, IconDownload, IconMovie, IconPhoto, IconPlayerPlay, IconVideo } from '@tabler/icons-react'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { LibraryDocument } from './librarySession'
import { crewSceneUnitNumber, sceneProductionLists, makeShotDirectory, sceneShotReferences, sceneShotOutput } from './sceneProductionShotModel'
import { SceneShotReferences } from './SceneShotReferences'
import './sceneProductionShots.css'

type Props = {
  projectId: string; canvasId: string; doc: LibraryDocument; sceneId: string
  onInspect: (id: string) => void; onGenerate: (id: string) => void; onReviewAsset: (id: string) => void
  onOpenShot: (id: string) => void; onOpenCanvas: () => void
  onOpenVideo: (mode: 'review' | 'export') => void
}

function shotLabel(node: GenerationCanvasNode) {
  const unit = crewSceneUnitNumber(node)
  const label = unit !== undefined ? '第 ' + String(unit).padStart(2, '0') + ' 段' : node.shotIndex ? '镜 ' + node.shotIndex : ''
  const title = unit !== undefined
    ? node.title.replace(/^第\s*0*\d+\s*段\s*[·｜|]?\s*/u, '').replace(/[｜|]\s*unit-\d+$/u, '')
    : node.title
  const technical = /^[a-f0-9]{32,}(?:\.\w+)?$/i.test(title)
  const short = technical ? (node.kind === 'image' ? '图片' : '镜头') : title
  return { label, title: short, row: unit !== undefined ? label : [label, short].filter(Boolean).join(' · ') }
}

function shotState(node: GenerationCanvasNode) {
  const state = { queued: '已排队', running: '正在生成', recoverable: '任务待找回', error: '本次生成失败', success: '', idle: '' }[node.status || 'idle']
  return [state || sceneShotOutput(node), node.locked && '已锁定'].filter(Boolean).join(' · ')
}

export function SceneProductionShots({ projectId, canvasId, doc, sceneId, onInspect, onGenerate, onReviewAsset, onOpenShot, onOpenCanvas, onOpenVideo }: Props) {
  const project = useProjectCanvasStore()
  const active = canvasId === project.activeCanvasId
  const liveNodes = useGenerationCanvasStore(state => state.nodes)
  const liveEdges = useGenerationCanvasStore(state => state.edges)
  const ready = useGenerationCanvasStore(state => state.isReady)
  const canvas = project.projectId === projectId ? project.canvases.find(row => row.id === canvasId) : undefined
  const nodes = active ? liveNodes : canvas?.snapshot.nodes
  const edges = active ? liveEdges : canvas?.snapshot.edges
  const [tab, setTab] = useState<'videos' | 'images'>()
  const [chosen, setChosen] = useState({ videos: '', images: '' })
  const lists = useMemo(() => sceneProductionLists(nodes ?? []), [nodes])
  const kind = tab && lists[tab].length ? tab : lists.videos.length ? 'videos' : 'images'
  const shots = lists[kind]
  const node = shots.find(item => item.id === chosen[kind]) ?? shots[0]
  const directory = useMemo(() => makeShotDirectory(doc, projectId), [doc, projectId])
  const model = useMemo(() => {
    if (!canvas || !nodes || !edges || !node) return
    const entries = active ? project.canvases : project.canvases.map(entry => entry.id === project.activeCanvasId
      ? { ...entry, snapshot: { ...entry.snapshot, nodes: liveNodes, edges: liveEdges } } : entry)
    return sceneShotReferences(node, nodes, edges, canvas, entries, sceneId, directory)
  }, [active, canvas, nodes, edges, liveNodes, liveEdges, node, project, sceneId, directory])

  if (!canvas || !ready && active) return <p role="status">正在读取场次画布…</p>
  if (!node || !model) return <section className="scene-shot-empty"><IconMovie size={28} aria-hidden="true" /><h3>本场还没有镜头</h3>
    <p>在场次画布添加镜头或视频节点后，就能在这里核对引用。</p>
    <button type="button" className="primary" onClick={onOpenCanvas}>进入画布添加镜头</button>
  </section>
  const selected = shotLabel(node)
  const mixed = lists.videos.length > 0 && lists.images.length > 0
  const firstOther = shots.findIndex(shot => crewSceneUnitNumber(shot) === undefined)
  const hasVideo = lists.videos.some(shot => [shot.result, ...(shot.history ?? [])].some(r => r?.type === 'video' && r.url))
  return <section className="scene-production-shots" aria-label="本场镜头与引用">
    <section className="scene-shot-index">
      <h3>本场镜头{!mixed && <small> {shots.length}</small>}</h3>
      {mixed && <div className="scene-shot-tabs" role="group" aria-label="镜头类型">
        <button type="button" aria-pressed={kind === 'videos'} onClick={() => setTab('videos')}>视频 {lists.videos.length}</button>
        <button type="button" aria-pressed={kind === 'images'} onClick={() => setTab('images')}>图片 {lists.images.length}</button>
      </div>}
      <nav key={kind} aria-label="选择本场镜头">
        {shots.map((shot, i) => <Fragment key={shot.id}>
          {firstOther > 0 && i === firstOther && <small className="scene-shot-other">其他视频</small>}
          <button type="button" aria-pressed={shot.id === node.id} title={shot.title}
            onClick={() => setChosen(prev => ({ ...prev, [kind]: shot.id }))}>
            {kind === 'videos' ? <IconVideo size={16} aria-hidden="true" /> : <IconPhoto size={16} aria-hidden="true" />}
            <span><strong>{shotLabel(shot).row}</strong>
              <small className={shot.result?.url && shot.status === 'success' && shot.result.downloadStatus !== 'failed' ? 'scene-ready' : undefined}>{shotState(shot)}</small></span>
          </button>
        </Fragment>)}
      </nav>
      {hasVideo && <div className="scene-production-video" role="group" aria-label="本场视频">
        <button type="button" aria-label="审看本场视频" onClick={() => onOpenVideo('review')}><IconPlayerPlay size={15} />审片</button>
        <button type="button" aria-label="导出本场视频素材" onClick={() => onOpenVideo('export')}><IconDownload size={15} />导出</button>
      </div>}
    </section>
    <section className="scene-shot-detail" aria-label={node.title + '详情'} key={node.id}>
      <header>
        <div><small>{[selected.label, shotState(node)].filter(Boolean).join(' · ')}</small><h4>{selected.title || selected.row}</h4></div>
        <button type="button" className="primary" onClick={() => onOpenShot(node.id)}>进入镜头<IconArrowUpRight size={16} aria-hidden="true" /></button>
      </header>
      <SceneShotReferences {...{ projectId, sceneId, canvasId, doc, node, model, directory, onInspect, onGenerate, onReviewAsset }} />
      {node.result?.url && node.result.type === 'video' && <video controls preload="metadata" src={node.result.url} aria-label={node.title + '成片'} />}
      {node.result?.url && node.result.type === 'image' && <img className="scene-shot-output" src={node.result.url} alt={node.title + '成图'}
        data-drama-preview-src={node.result.url} data-drama-preview-label={node.title + '成图'} data-drama-preview-name={node.title} />}
    </section>
  </section>
}
