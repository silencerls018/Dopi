import { assetText } from './assetText'
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { IconFocusCentered, IconMinus, IconPhoto, IconPlus } from '@tabler/icons-react'
import { characterGraphPortrait, projectCharacterGraph, type CharacterGraph, type CharacterGraphAsset } from './characterGraph'
import { graphCardHeight, graphLabel, layoutCharacters, portraitWidth, relationshipPath, type GraphPoint } from './characterGraphLayout'
import { portraitStatus } from './characterGraphAssets'
import './characterNetwork.css'

const zoomLevels = [0.75, 1, 1.35, 1.75, 2.4]

function keyboardSelect(e: KeyboardEvent, action: () => void) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  e.preventDefault()
  action()
}

function RoleCard({ name, width, asset, clipId }: { name: string; width: number; asset?: CharacterGraphAsset; clipId: string }) {
  const [unavailable, setUnavailable] = useState(false)
  const left = -width / 2 + 8, top = -graphCardHeight / 2 + 8, textX = left + portraitWidth + 10
  const photo = !unavailable && asset?.finalImageUrl
  const status = unavailable ? assetText('定稿图加载失败') : portraitStatus(asset)
  return <>
    <title>{[name, asset?.name, status].filter(Boolean).join(' · ')}</title>
    <rect className="dr-graph-card" x={-width / 2} y={-graphCardHeight / 2} width={width} height={graphCardHeight} rx={10} />
    <rect className="dr-graph-thumbnail" x={left} y={top} width={portraitWidth} height={graphCardHeight - 16} rx={6} />
    {photo
      ? <image href={photo} x={left} y={top} width={portraitWidth} height={graphCardHeight - 16}
          clipPath={`url(#${clipId})`} preserveAspectRatio={asset?.finalImageLabel === '正式三视图' ? 'xMidYMid meet' : 'xMidYMid slice'}
          onError={() => setUnavailable(true)} />
      : <IconPhoto x={left + portraitWidth / 2 - 10} y={-10} size={20} stroke={1.25} className="dr-graph-empty-photo" aria-hidden="true" />}
    <text className="dr-graph-name" x={textX} y={-3}>{graphLabel(name)}</text>
    <text className="dr-graph-status" x={textX} y={15}>{status}</text>
  </>
}

/** Optional full network. Dragging pins a card; a click opens the same focus view as the cast directory. */
export function CharacterNetwork({ source, focus, onFocus }: {
  source: CharacterGraph
  focus: string
  onFocus: (key: string, other?: string) => void
}) {
  const graph = useMemo(() => projectCharacterGraph(source, 'relations', ''), [source])
  const portraits = useMemo(() => new Map(graph.roles.map(role =>
    [role.key, characterGraphPortrait(source.assetsByRole.get(role.key))])), [source, graph])
  const dragged = useRef(false)
  const id = useId()
  const arrow = id + '-arrow', clip = id + '-portrait'
  const [pins, setPins] = useState(new Map<string, GraphPoint>())
  const [drag, setDrag] = useState<{ key: string; point: GraphPoint } | null>(null)
  const [zoomIndex, setZoomIndex] = useState(1)
  const layout = useMemo(() => layoutCharacters(graph, pins), [graph, pins])
  const zoom = zoomLevels[zoomIndex]
  const extent = zoom * 100 + '%'
  // Fit sparse diagrams to the visible workspace. Keep dense relationship labels legible.
  const minScale = graph.roles.length > 12 ? 0.85 * zoom : 0
  const rolesByKey = useMemo(() => new Map(graph.roles.map(role => [role.key, role.name])), [graph])
  const svgRef = useRef<SVGSVGElement>(null)
  const moving = useRef<{ key: string; pointerId: number; offset: GraphPoint; start: GraphPoint } | null>(null)
  const screenPoint = (e: PointerEvent): GraphPoint => {
    const matrix = svgRef.current!.getScreenCTM()!
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
  }
  function dragRole(e: PointerEvent<SVGGElement>, key: string) {
    if (moving.current || e.button !== 0) return
    const p = layout.points.get(key)!
    const start = screenPoint(e)
    moving.current = { key, pointerId: e.pointerId, start, offset: { x: p.x - start.x, y: p.y - start.y } }
    e.currentTarget.setPointerCapture(e.pointerId)
    dragged.current = false
  }
  function move(e: PointerEvent, release: boolean) {
    const d = moving.current
    if (!d || e.pointerId !== d.pointerId) return
    const pointer = screenPoint(e)
    const w = layout.points.get(d.key)!.w / 2 + 6
    const point = { x: Math.max(w, Math.min(layout.width - w, pointer.x + d.offset.x)),
      y: Math.max(graphCardHeight / 2 + 8, Math.min(layout.height - graphCardHeight / 2 - 8, pointer.y + d.offset.y)) }
    if (Math.hypot(pointer.x - d.start.x, pointer.y - d.start.y) > 4) dragged.current = true
    if (release) {
      if (dragged.current) setPins(prev => new Map(prev).set(d.key, point))
      moving.current = null
      setDrag(null)
    } else setDrag({ key: d.key, point })
  }
  const pos = (key: string) => drag?.key === key ? drag.point : layout.points.get(key)!
  return <div className="dr-graph-viewport">
    <div className="dr-graph-zoom">
      <button type="button" aria-label={assetText('缩小关系图')} disabled={zoomIndex === 0} onClick={() => setZoomIndex(i => i - 1)}><IconMinus size={15} /></button>
      <button type="button" aria-label={assetText('重置关系图布局')} title={assetText('重置布局')} onClick={() => { setPins(new Map()); setZoomIndex(1) }}><IconFocusCentered size={16} /></button>
      <button type="button" aria-label={assetText('放大关系图')} disabled={zoomIndex === zoomLevels.length - 1} onClick={() => setZoomIndex(i => i + 1)}><IconPlus size={15} /></button>
    </div>
    <div className="dr-graph-scroll">
      <svg ref={svgRef} role="group" aria-label={assetText('全剧剧情连线图')} viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ width: extent, height: extent, minWidth: Math.round(layout.width * minScale), minHeight: Math.round(layout.height * minScale) }}
        onPointerMove={e => move(e, false)} onPointerUp={e => move(e, true)}
        onPointerCancel={() => { moving.current = null; setDrag(null) }}>
        <defs>
          <marker id={arrow} viewBox="0 0 10 10" markerWidth="11" markerHeight="11" refX="9" refY="5"
            markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <path d="M 0 0.5 L 9 5 L 0 9.5 Z" fill="context-stroke" />
          </marker>
          <clipPath id={clip} clipPathUnits="objectBoundingBox"><rect width="1" height="1" rx=".12" /></clipPath>
        </defs>
        {graph.edges.map(edge => {
          const path = relationshipPath(pos(edge.from), layout.points.get(edge.from)!.w, pos(edge.to), layout.points.get(edge.to)!.w, edge.parallelOffset)
          if (!path) return null
          const connected = focus === edge.from || focus === edge.to
          const label = [...new Set(edge.evidence.map(e => e.label))].join('、')
          const description = `${rolesByKey.get(edge.from)} ${edge.bidirectional ? '↔' : '→'} ${rolesByKey.get(edge.to)}，${label}`
          const choose = () => focus === edge.to ? onFocus(edge.to, edge.from) : onFocus(edge.from, edge.to)
          return <g key={edge.id} className={'dr-graph-edge' + (connected ? '' : ' is-muted')} role="button" tabIndex={0}
            onClick={choose} onKeyDown={e => keyboardSelect(e, choose)}
            data-from={edge.from} data-to={edge.to} aria-label={description}>
            <title>{description}</title>
            <path className="dr-graph-hit" d={path.d} />
            <path className="dr-graph-line" d={path.d}
              markerEnd={`url(#${arrow})`} markerStart={edge.bidirectional ? `url(#${arrow})` : undefined}
              strokeWidth={Math.min(4, 1.5 + Math.log(edge.scenes.size))} />
            <text x={path.label.x} y={path.label.y-6} textAnchor="middle"
              className={graph.edges.length > 9 ? 'dr-graph-label-on-focus' : undefined}>{graphLabel(label)}</text>
          </g>
        })}
        {graph.roles.map(role => {
          const p = pos(role.key), w = layout.points.get(role.key)!.w
          const choose = () => onFocus(role.key)
          const asset = portraits.get(role.key)
          return <g key={role.key} data-role-key={role.key} transform={`translate(${p.x} ${p.y})`}
            className={'dr-graph-node' + (focus === role.key ? ' selected' : '')}
            tabIndex={0} role="button" aria-label={assetText('查看人物 ') + role.name} aria-pressed={focus === role.key}
            onPointerDown={e => dragRole(e, role.key)} onClick={e => { if (!e.detail || !dragged.current) choose() }} onKeyDown={e => keyboardSelect(e, choose)}>
            <RoleCard key={asset?.finalImageUrl} name={role.name} width={w} asset={asset} clipId={clip} />
          </g>
        })}
      </svg>
    </div>
  </div>
}
