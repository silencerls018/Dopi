import { useTranslation } from 'react-i18next'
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


export function BlockingShotPicture({ shot, nodes, edges, onDrawShot }: ShotPictureProps & { shot: GenerationCanvasNode }) {
  const { t } = useTranslation()
  const roles = { start: t('runtime.sceneBlocking.opening'), end: t('runtime.sceneBlocking.ending'), both: t('runtime.sceneBlocking.both'), moment: t('runtime.sceneBlocking.middle') }
  const [error, setError] = useState('')
  const { sourcesByUrl } = shotDiagramSources(nodes)
  const pictures = new Map<string, string>()
  for (const { url, role } of explicitShotDiagramReferences(shot.prompt ?? '', new Set(sourcesByUrl.keys()))) {
    pictures.set(url, role ? roles[role] : t('runtime.sceneBlocking.shotReference'))
  }
  for (const url of promptMediaEdgeInputs(shot, nodes, edges).connectedDiagramUrls) {
    if (!pictures.has(url)) pictures.set(url, t('runtime.sceneBlocking.shotReference'))
  }
  const drawing = nodes.find(node => isBoundShotBlockingImage(node) && node.meta?.blockingForVideoNodeId === shot.id)
  const running = drawing?.status === 'running' || drawing?.status === 'queued'
  const ready = pictures.size > 0
  const available = drawing?.result?.type === 'image' && drawing.result.url
  const canRequest = !shot.locked && !!shot.prompt?.trim() && !running
  return <section className="blocking-shot-picture" aria-label={t('runtime.sceneBlocking.shotDiagram')}>
    {ready ? <div className="blocking-shot-images">
      {[...pictures].map(([url, label]) => <figure key={url}><img src={url} alt={t('runtime.sceneBlocking.namedDiagram', { label })} /><figcaption>{label}</figcaption></figure>)}
    </div> : available ? <img src={available} alt={t('runtime.sceneBlocking.drawnDiagram')} /> :
      <div aria-hidden className="blocking-diagram-example">
        <IconUser size={34} /><IconArrowRight size={22} /><IconArrowRight size={22} /><IconUser size={34} />
      </div>}
    <h3>{ready ? t('runtime.sceneBlocking.diagramInUse') : running ? t('runtime.sceneBlocking.drawingShot') : available ? t('runtime.sceneBlocking.diagramNotInUse') : t('runtime.sceneBlocking.explainPositions')}</h3>
    <p>{ready ? t('runtime.sceneBlocking.diagramHelp') :
      running ? t('runtime.sceneBlocking.seeImageNode') :
      available ? t('runtime.sceneBlocking.mentionDiagram') :
      onDrawShot ? t('runtime.sceneBlocking.drawingHelp') :
      t('runtime.sceneBlocking.openForDrawing')}</p>
    {onDrawShot && !running && <button type="button" className={ready || available ? '' : 'blocking-primary'} disabled={!canRequest}
      onClick={() => { if (!onDrawShot(shot.id)) setError(t('runtime.sceneBlocking.openFailed')) }}>
      <IconSparkles size={16} aria-hidden />{ready || available ? t('runtime.sceneBlocking.adjustDiagram') : t('runtime.sceneBlocking.drawDiagram')}
    </button>}
    {onDrawShot && !running && <small>{shot.locked ? t('runtime.sceneBlocking.unlockFirst') : !shot.prompt?.trim() ? t('runtime.sceneBlocking.enterShotFirst') : t('runtime.sceneBlocking.confirmSend')}</small>}
    {error && <small role="alert">{error}</small>}
  </section>
}
