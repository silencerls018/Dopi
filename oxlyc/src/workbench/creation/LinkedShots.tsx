import React from 'react'
import { IconArrowUpRight, IconChevronDown, IconChevronRight, IconPhoto, IconVideo } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import { toast } from '../../ui/toast'
import { useWorkbenchStore } from '../workbenchStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { revealScriptNode } from './createNodeFromSelection'
import type { ScriptLink } from './scriptLinks'

function statusKey(node: GenerationCanvasNode) {
  if (node.status === 'recoverable' || node.result?.downloadStatus === 'failed') return 'recover'
  if (node.status === 'error') return 'failed'
  if (node.status === 'queued' || node.status === 'running') return 'pending'
  return node.result?.url ? 'ready' : 'sent'
}

function LinkedPreview({ node }: { node: GenerationCanvasNode }) {
  const ref = React.useRef<HTMLSpanElement>(null)
  const [inViewport, setVisible] = React.useState(false)
  React.useEffect(() => {
    if (!ref.current || !node.result?.url) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [node.result?.url])
  const result = node.result
  return <span ref={ref} className="creation-thumb">
    {node.kind === 'video' ? <IconVideo size={20} /> : <IconPhoto size={20} />}
    {inViewport && result?.url && (result.type === 'image' || result.type === 'video') &&
      <AssetThumbnail kind={result.type} url={result.url}
        fallbackUrl={result.thumbnailUrl !== result.url ? result.thumbnailUrl : undefined} />}
  </span>
}

export function LinkedShots({ sceneCode, links }: { sceneCode?: string; links: ScriptLink[] }) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = React.useState(false)
  const active = useWorkbenchStore(s => s.workspaceMode === 'creation')
  const { projectId, activeCanvasId, canvases } = useProjectCanvasStore()
  const live = useGenerationCanvasStore(s => active ? s.nodes : null)
  const shots = React.useMemo(() => {
    const interested = new Set(links.filter(l => !sceneCode || sceneCode === l.sceneCode).map(l => l.canvasId))
    const maps = new Map(canvases.filter(c => interested.has(c.id)).map(c => {
      const nodes = c.id === activeCanvasId ? live || [] : c.snapshot.nodes
      return [c.id, { name: c.name, nodes: new Map(nodes.filter(Boolean).map(n => [n.id, n])) }]
    }))
    return links.flatMap(link => {
      const canvas = maps.get(link.canvasId)
      const node = canvas?.nodes.get(link.nodeId)
      return node && canvas && (!sceneCode || link.sceneCode === sceneCode) ? [{ link, node, name: canvas.name }] : []
    })
  }, [sceneCode, links, canvases, activeCanvasId, live])
  if (!shots.length || !active) return null
  return <div className="creation-linked">
    <button type="button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
      {collapsed ? <IconChevronRight size={15}/> : <IconChevronDown size={15}/>}
      {t('creationAi.studio.linked')}<span>{shots.length}</span>
    </button>
    {!collapsed && <div className="creation-reel">
      {shots.map(({ link, node, name }) => {
        const status = statusKey(node)
        return <button key={link.canvasId + ':' + link.nodeId} type="button"
          title={t('creationAi.studio.locate') + ' · ' + name + ' · ' + link.text}
          onClick={() => {
            try { revealScriptNode(projectId, link.canvasId, link.nodeId) }
            catch (e) { toast(e instanceof Error ? e.message : String(e), 'warning') }
          }}>
          <LinkedPreview node={node} />
          <span className="creation-shot-caption">
            <strong>{link.text}</strong><span>{name} · <span data-status={status}>{t('creationAi.studio.' + status)}</span></span>
          </span>
          <IconArrowUpRight size={15} />
        </button>
      })}
    </div>}
  </div>
}
