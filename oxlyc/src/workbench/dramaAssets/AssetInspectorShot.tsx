import React from 'react'
import { buildProjectReferenceCandidates } from '../generationCanvas/nodes/magicReferenceLinks'
import { connectMagicReferenceCandidate } from '../generationCanvas/nodes/magicReferenceConnection'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { isShotNumberedNode } from '../generationCanvas/model/shotNumbering'
import { withCanvasGestureContext } from '../generationCanvas/events/canvasGestureContext'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { DramaAsset } from './model'
import type { DramaImageRef } from './persistence'
import { dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'
import type { LibraryDocument } from './librarySession'

export function AssetInspectorShot({ asset, image, projectId, doc }: { asset: DramaAsset; image: DramaImageRef; projectId: string; doc: LibraryDocument }) {
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const projectMatches = useProjectCanvasStore(state => state.projectId === projectId)
  const nodes = useGenerationCanvasStore(state => state.nodes)
  const selected = useGenerationCanvasStore(state => state.selectedNodeIds)
  const shots = nodes.filter(node => !node.locked && isShotNumberedNode(node))
  const selectedShots = shots.filter(node => selected.includes(node.id))
  const [choice, choose] = React.useState('')
  const chosen = shots.find(node => node.id === choice) || (!choice && selectedShots.length === 1 ? selectedShots[0] : undefined)
  const [feedback, setFeedback] = React.useState('')
  const attach = () => {
    try {
      const live = useProjectCanvasStore.getState()
      if (live.projectId !== projectId || image.projectId !== projectId || live.activeCanvasId !== canvasId) throw new Error('当前项目或场次已变更')
      if (!chosen) throw new Error('请选择镜头')
      const card = dramaVideoAssetDirectory(doc, projectId).find(card => card.id === asset.id)
      if (!card) throw new Error('该资产已归档或移除，请重新选择。')
      const [source] = buildProjectReferenceCandidates({
        activeCanvasId: canvasId, currentNodes: [], canvases: [], targetNodeId: chosen.id,
        projectAssets: [{ id: image.mediaKey, name: asset.name, relativePath: image.mediaKey, semanticTag: asset.category, url: image.url, kind: 'image', dramaAsset: card }],
      })
      const result = connectMagicReferenceCandidate(chosen.id, source, undefined, change => {
        useGenerationCanvasStore.getState().captureHistory()
        withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true }, change)
      })
      if (result.status === 'full') throw new Error('此镜头已没有可用的参考图槽位')
      if (result.status === 'unsupported') throw new Error('此镜头当前模型不支持该参考图')
      setFeedback(result.status === 'already' ? '此镜头已引用这张图' : '已将图片挂到「' + chosen.title + '」')
    } catch (e) { setFeedback(e instanceof Error ? e.message : String(e)) }
  }
  if (!projectMatches || !shots.length) return null
  return <details><summary>用于当前场次镜头</summary>
    <label>目标镜头<select value={chosen?.id || ''} onChange={event => { choose(event.target.value); setFeedback('') }}>
      <option value="">选择镜头</option>
      {shots.map(node => <option key={node.id} value={node.id}>{node.title}</option>)}
    </select></label>
    <button disabled={!chosen} onClick={attach}>{isFinalDramaTurnaround(doc.generation[asset.id]) ? '将正式三视图挂为参考'
      : doc.generation[asset.id]?.provisional ? '将暂用图挂为参考' : '将定稿图挂为参考'}</button>
    {feedback && <p role="status">{feedback}</p>}
  </details>
}
