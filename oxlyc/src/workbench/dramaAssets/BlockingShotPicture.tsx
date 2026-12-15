import { IconArrowRight, IconSparkles, IconUser } from '@tabler/icons-react'
import { useState } from 'react'
import { promptMediaEdgeInputs } from '../../../electron/shared/promptMediaEdges'
import { explicitShotDiagramReferences } from '../../../electron/shared/shotBlockingMentions'
import { shotDiagramSources, type ShotDiagramEdge } from '../../../electron/shared/shotBlockingAssetEdges'
import { isBoundShotBlockingImage } from '../../../electron/shared/shotBlockingLinks'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

export type ShotPictureProps = {
  nodes: readonly GenerationCanvasNode[]
  edges: readonly ShotDiagramEdge[]
  onDrawShot?: (id: string) => boolean
}

const roles = { start: '开场', end: '结尾', both: '开场与结尾', moment: '镜中' }

export function BlockingShotPicture({ shot, nodes, edges, onDrawShot }: ShotPictureProps & { shot: GenerationCanvasNode }) {
  const [error, setError] = useState('')
  const { sourcesByUrl } = shotDiagramSources(nodes)
  const pictures = new Map<string, string>()
  for (const { url, role } of explicitShotDiagramReferences(shot.prompt ?? '', new Set(sourcesByUrl.keys()))) {
    pictures.set(url, role ? roles[role] : '本镜参考')
  }
  for (const url of promptMediaEdgeInputs(shot, nodes, edges).connectedDiagramUrls) {
    if (!pictures.has(url)) pictures.set(url, '本镜参考')
  }
  const drawing = nodes.find(node => isBoundShotBlockingImage(node) && node.meta?.blockingForVideoNodeId === shot.id)
  const running = drawing?.status === 'running' || drawing?.status === 'queued'
  const ready = pictures.size > 0
  const available = drawing?.result?.type === 'image' && drawing.result.url
  const canRequest = !shot.locked && !!shot.prompt?.trim() && !running
  return <section className="blocking-shot-picture" aria-label="本镜站位图">
    {ready ? <div className="blocking-shot-images">
      {[...pictures].map(([url, label]) => <figure key={url}><img src={url} alt={label + '站位图'} /><figcaption>{label}</figcaption></figure>)}
    </div> : available ? <img src={available} alt="本镜已画好的站位图" /> :
      <div aria-hidden className="blocking-diagram-example">
        <IconUser size={34} /><IconArrowRight size={22} /><IconArrowRight size={22} /><IconUser size={34} />
      </div>}
    <h3>{ready ? '本镜已引用站位图' : running ? '正在绘制本镜站位图' : available ? '这张图还未用于本镜' : '用图说明人物位置'}</h3>
    <p>{ready ? '图片用于参考人物的位置和朝向，图上的线条和姓名只作标记。' :
      running ? '完成后可在画布上查看图片节点。' :
      available ? '在视频节点的「素材引用」中用 @ 选择这张站位图。' :
      onDrawShot ? '画布助手会根据本镜内容画出人物位置和朝向。' :
      '在画布上打开这个视频节点，可以请画布助手为本镜绘图。'}</p>
    {onDrawShot && !running && <button type="button" className={ready || available ? '' : 'blocking-primary'} disabled={!canRequest}
      onClick={() => { if (!onDrawShot(shot.id)) setError('无法打开本镜任务，请在当前画布重新选择视频节点。') }}>
      <IconSparkles size={16} aria-hidden />{ready || available ? '让画布助手调整本镜站位图' : '让画布助手画本镜站位图'}
    </button>}
    {onDrawShot && !running && <small>{shot.locked ? '请先解锁视频节点。' : !shot.prompt?.trim() ? '请先在视频节点填写本镜内容。' : '下一步在画布助手中确认发送。'}</small>}
    {error && <small role="alert">{error}</small>}
  </section>
}
