import { useMemo, useState } from 'react'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import type { MagicReferenceIntent, ProjectReferenceCandidate } from '../generationCanvas/nodes/magicReferenceLinks'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { getLibrarySession, type LibraryDocument } from './librarySession'
import { attachSceneShotVersion } from './sceneProductionAttach'
import { orderedSceneProductionNodes, makeShotDirectory, sceneShotReferences, cardForSceneReference, sceneShotOutput, sceneShotVersionAlternatives } from './sceneProductionShotModel'
import './sceneProductionShots.css'

type Props = {
  projectId: string; canvasId?: string; doc: LibraryDocument; sceneId: string
  onInspect: (id: string) => void; onGenerate: (id: string) => void; onReviewAsset: (id: string) => void
  onOpenShot: (id: string) => void; onOpenCanvas?: () => void
}

function referenceName(candidate: ProjectReferenceCandidate) {
  return candidate.title + ' · ' + candidate.canvasName
}

function ConnectChoice({ options, disabled, attach }: {
  options: ProjectReferenceCandidate[]; disabled: boolean; attach: (key: string) => void
}) {
  const [value, setValue] = useState('')
  if (!options.length) return null
  if (options.length === 1) return <button type="button" disabled={disabled} onClick={() => attach(options[0].key)}>接入 {options[0].title}</button>
  const selected = options.find(row => row.key === value)
  return <div className="scene-shot-choice">
    <select aria-label="选择引用版本" value={selected?.key || ''} disabled={disabled} onChange={e => setValue(e.target.value)}>
      <option value="">选择素材版本</option>
      {options.map(row => <option key={row.key} value={row.key}>{referenceName(row)}</option>)}
    </select>
    {selected?.assetKind === 'image' && <img src={selected.url} alt={selected.title} />}
    <button type="button" disabled={disabled || !selected} onClick={() => selected && attach(selected.key)}>接入所选版本</button>
  </div>
}

function matchingCards(intent: MagicReferenceIntent, cards: DramaVideoAsset[], bindings: unknown, sceneId: string) {
  if (intent.key.startsWith('voice:')) return []
  const pinned = Array.isArray(bindings) ? bindings.filter(b => b && (b.tag === intent.name || b.name === intent.name)) : []
  if (pinned.length) return cards.filter(card => pinned.some(b => b.id === card.id || b.id === card.imageVersionId))
  const matched = cards.filter(card => !card.sourceAssetId && (card.name === intent.name || card.aliases.includes(intent.name)))
  const scoped = matched.filter(card => card.sceneIds.includes(sceneId))
  return scoped.length ? scoped : matched
}

export function SceneProductionShots({ projectId, canvasId, doc, sceneId, onInspect, onGenerate, onReviewAsset, onOpenShot, onOpenCanvas }: Props) {
  const project = useProjectCanvasStore()
  const active = !!canvasId && canvasId === project.activeCanvasId
  const liveNodes = useGenerationCanvasStore(state => state.nodes)
  const liveEdges = useGenerationCanvasStore(state => state.edges)
  const ready = useGenerationCanvasStore(state => state.isReady)
  const canvas = project.projectId === projectId ? project.canvases.find(row => row.id === canvasId) : undefined
  const nodes = active ? liveNodes : canvas?.snapshot.nodes
  const edges = active ? liveEdges : canvas?.snapshot.edges
  const [chosenId, setChosen] = useState('')
  const [feedback, setFeedback] = useState<{ nodeId: string; message: string; error?: boolean }>()
  const shots = useMemo(() => orderedSceneProductionNodes(nodes ?? []), [nodes])
  const node = shots.find(item => item.id === chosenId) ?? shots[0]
  const directory = useMemo(() => makeShotDirectory(doc, projectId), [doc, projectId])
  const model = useMemo(() => {
    if (!canvas || !nodes || !edges || !node) return
    const entries = active ? project.canvases : project.canvases.map(entry => entry.id === project.activeCanvasId
      ? { ...entry, snapshot: { ...entry.snapshot, nodes: liveNodes, edges: liveEdges } } : entry)
    return sceneShotReferences(node, nodes, edges, canvas, entries, sceneId, directory)
  }, [active, canvas, nodes, edges, liveNodes, liveEdges, node, project, sceneId, directory])

  if (!canvas) return <p className="scene-shot-empty">关联场次画布后，可查看这里的镜头和素材引用。</p>
  if (!ready && active) return <p role="status">正在读取场次画布…</p>
  if (!node || !model) return <section className="scene-shot-empty"><h3>本场还没有镜头</h3>
    <p>在场次画布添加镜头或视频节点，即可在这里核对素材并查看成品。</p>
    {onOpenCanvas && <button type="button" onClick={onOpenCanvas}>进入画布添加镜头</button>}
  </section>
  const disabled = !!node.locked || ['queued', 'running', 'recoverable'].includes(node.status || '')
  const attach = (candidateKey: string, intentKey?: string, replaceUrl?: string) => {
    try {
      const current = getLibrarySession(projectId).snapshot().document
      if (!current) throw new Error('资产库尚未就绪，请稍后重试。')
      const message = attachSceneShotVersion({ projectId, canvasId: canvas.id, sceneId, nodeId: node.id, candidateKey, intentKey, replaceUrl }, current)
      setFeedback({ nodeId: node.id, message })
    } catch (e) { setFeedback({ nodeId: node.id, message: e instanceof Error ? e.message : String(e), error: true }) }
  }
  const missing = model.intents.filter(intent => !intent.url || !model.connected.has(intent.url))
  const seen = new Set<string>()
  const other = model.candidates.filter(row => {
    if (!row.node.meta?.dramaAssetId || !directory.cards.some(card => card.id === row.node.meta?.dramaAssetId && card.sceneIds.includes(sceneId))) return false
    const key = JSON.stringify([row.node.meta.dramaAssetId, row.url])
    if (seen.has(key) || model.connected.has(row.url)) return false
    seen.add(key)
    return true
  })
  const state = { queued: '已排队', running: '正在生成', recoverable: '任务待找回', error: '本次生成失败', success: '', idle: '' }[node.status || 'idle']
  return <section className="scene-production-shots" aria-label="本场镜头与引用">
    <header><h3>本场镜头 <small>{shots.length}</small></h3></header>
    <nav aria-label="选择本场镜头">{shots.map(shot => <button type="button" key={shot.id}
      aria-pressed={shot.id === node.id} onClick={() => { setChosen(shot.id); setFeedback(undefined) }}>
      <strong>{shot.shotIndex ? '镜 ' + shot.shotIndex + ' · ' : ''}{shot.title}</strong><small>{sceneShotOutput(shot)}</small>
    </button>)}</nav>
    <section className="scene-shot-detail" aria-label={node.title + '详情'} key={JSON.stringify([canvas.id, node.id])}>
      <header><div><h4>{node.title}</h4><small>{[sceneShotOutput(node), state, node.locked && '镜头已锁定'].filter(Boolean).join(' · ')}</small></div>
        <button type="button" onClick={() => onOpenShot(node.id)}>进入镜头</button></header>
      {node.result?.url && node.result.type === 'video' && <video controls preload="metadata" src={node.result.url} aria-label={node.title + '成片'} />}
      {node.result?.url && node.result.type === 'image' && <img className="scene-shot-output" src={node.result.url} alt={node.title + '成图'} />}
      <h5>当前参考</h5>
      {model.refs.length ? <ul>{model.refs.map((ref, i) => {
        const card = cardForSceneReference(directory.cards, ref.url, ref.source)
        const alternatives = ref.url && card ? sceneShotVersionAlternatives(model, directory.cards, ref.url) : []
        return <li key={i}><span>{ref.slot} · {card?.name || ref.source?.title || '上传的参考文件'}</span>
          {card && <button type="button" onClick={() => onInspect(card.sourceAssetId || card.id)}>{card.sourceAssetId ? '历史版本' : '查看资产'}</button>}
          {alternatives.length > 0 && <details><summary>更换引用版本</summary>
            <ConnectChoice options={alternatives} disabled={disabled} attach={key => attach(key, undefined, ref.url!)} /></details>}
          {ref.status !== 'resolved' && <small>{ref.status === 'edge' ? '画布连线，未进入模型参考槽' : ref.status === 'pending-extraction' ? '待提取帧' : '等待上游出图'}</small>}</li>
      })}</ul> : <p>尚未接入参考。</p>}
      {(missing.length > 0 || model.requiredSlots.length > 0) && <><h5>待处理</h5><ul>
        {model.requiredSlots.map(slot => <li key={slot.slotKind}>{slot.label} · 还需 {slot.min - slot.fills.length} 项</li>)}
        {missing.map(intent => <li key={intent.key}><strong>{intent.name || '提示词中的引用'}</strong>
          <small>{intent.candidates.length > 1 ? '待辨认版本' : intent.candidates.length ? '待接入' : '缺少可用素材'}</small>
          <ConnectChoice options={intent.candidates} disabled={disabled} attach={key => attach(key, intent.key)} />
          {!intent.candidates.length && matchingCards(intent, directory.cards, node.meta?.videoAssetBindings, sceneId).map(card => {
            const id = card.sourceAssetId || card.id
            return <button type="button" key={card.id} onClick={() => doc.generation[id]?.history?.length ? onReviewAsset(id) : onGenerate(id)}>
              {doc.generation[id]?.history?.length ? '选图' : '制作素材'} · {card.name}</button>
          })}</li>)}</ul></>}
      {!!other.length && <details><summary>添加其他本场素材</summary>
        <ConnectChoice options={other} disabled={disabled} attach={key => attach(key)} /></details>}
      {feedback?.nodeId === node.id && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    </section>
  </section>
}
