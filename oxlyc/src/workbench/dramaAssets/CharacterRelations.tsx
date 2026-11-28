import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { IconFocusCentered, IconMinus, IconPlus } from '@tabler/icons-react'
import type { DramaLibrary } from './model'
import { buildCharacterGraph, projectCharacterGraph, type CharacterGraph, type GraphEdge, type GraphMode } from './characterGraph'
import { graphLabel, layoutCharacters, type GraphPoint } from './characterGraphLayout'
import './CharacterRelations.css'

type Props = {
  raw?: Record<string, unknown>
  script?: string
  library?: DramaLibrary
  onAsset?: (id: string) => void
  onScene?: (id: string) => void
}
type Selection = { role: string } | { edge: string } | null
const modes: Record<GraphMode, string> = { relations: '剧情关系', scene: '同场出现', fragment: '同片段出现' }
const zoomLevels = [0.75, 1, 1.35, 1.75, 2.4]

function keyboardSelect(e: KeyboardEvent, action: () => void) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  e.preventDefault()
  action()
}

function Diagram({ graph, selection, select, mode }: {
  graph: ReturnType<typeof projectCharacterGraph>; selection: Selection; select: (s: Selection) => void; mode: GraphMode
}) {
  const [pins, setPins] = useState(new Map<string, GraphPoint>())
  const [drag, setDrag] = useState<{ key: string; point: GraphPoint } | null>(null)
  const [zoomIndex, setZoomIndex] = useState(1)
  const layout = useMemo(() => layoutCharacters(graph, pins), [graph, pins])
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
    select({ role: key })
  }
  function move(e: PointerEvent, release: boolean) {
    const d = moving.current
    if (!d || e.pointerId !== d.pointerId) return
    const pointer = screenPoint(e)
    const w = layout.points.get(d.key)!.w / 2 + 6
    const point = { x: Math.max(w, Math.min(layout.width - w, pointer.x + d.offset.x)),
      y: Math.max(23, Math.min(layout.height - 23, pointer.y + d.offset.y)) }
    if (release) {
      if (Math.hypot(pointer.x - d.start.x, pointer.y - d.start.y) > 2) setPins(prev => new Map(prev).set(d.key, point))
      moving.current = null
      setDrag(null)
    } else setDrag({ key: d.key, point })
  }
  const pos = (key: string) => drag?.key === key ? drag.point : layout.points.get(key)!
  const selectedRole = selection && 'role' in selection ? selection.role : ''
  return <div className="dr-graph-viewport">
    <div className="dr-graph-zoom">
      <button type="button" aria-label="缩小关系图" disabled={zoomIndex === 0} onClick={() => setZoomIndex(i => i - 1)}><IconMinus size={15} /></button>
      <button type="button" aria-label="重置关系图布局" title="重置布局" onClick={() => { setPins(new Map()); setZoomIndex(1) }}><IconFocusCentered size={16} /></button>
      <button type="button" aria-label="放大关系图" disabled={zoomIndex === zoomLevels.length - 1} onClick={() => setZoomIndex(i => i + 1)}><IconPlus size={15} /></button>
    </div>
    <div className="dr-graph-scroll">
      <svg ref={svgRef} role="group" aria-label="力导向人物关系图" viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ width: zoomLevels[zoomIndex] * 100 + '%', minWidth: Math.max(440, Math.round(layout.width * 0.65)) * zoomLevels[zoomIndex] }}
        onPointerMove={e => move(e, false)} onPointerUp={e => move(e, true)}
        onPointerCancel={() => { moving.current = null; setDrag(null) }}>
        {graph.edges.map(edge => {
          const a = pos(edge.from), b = pos(edge.to)
          const selected = selection && 'edge' in selection && selection.edge === edge.id
          const label = mode === 'relations' ? [...new Set(edge.evidence.map(e => e.label))].join('、') : edge.scenes.size + ' 场'
          const choose = () => select({ edge: edge.id })
          return <g key={edge.id} className={'dr-graph-edge ' + (selected ? 'selected' : '')} role="button" tabIndex={0}
            onClick={choose} onKeyDown={e => keyboardSelect(e, choose)}
            aria-label={`${rolesByKey.get(edge.from)}与${rolesByKey.get(edge.to)}，${label}`}>
            <line className="dr-graph-hit" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            <line className="dr-graph-line" strokeDasharray={mode === 'relations' ? undefined : '5 4'}
              x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={selected ? 3 : Math.min(4, 1.5 + Math.log(edge.scenes.size))} />
            {(selected || (mode === 'relations' && graph.edges.length <= 9)) &&
              <text x={(a.x+b.x)/2} y={(a.y+b.y)/2-4} textAnchor="middle">{graphLabel(label)}</text>}
          </g>
        })}
        {graph.roles.map(role => {
          const p = pos(role.key), w = layout.points.get(role.key)!.w
          const choose = () => select({ role: role.key })
          return <g key={role.key} transform={`translate(${p.x} ${p.y})`}
            className={'dr-graph-node' + (selectedRole === role.key ? ' selected' : '')}
            tabIndex={0} role="button" aria-label={'查看人物 ' + role.name} aria-pressed={selectedRole === role.key}
            onPointerDown={e => dragRole(e, role.key)} onClick={choose} onKeyDown={e => keyboardSelect(e, choose)}>
            <title>{role.name}</title><rect x={-w/2} y="-17" rx="17" width={w} height="34" />
            <text y="5" textAnchor="middle">{graphLabel(role.name)}</text>
          </g>
        })}
      </svg>
    </div>
  </div>
}

function EdgeDetails({ edge, graph, onScene }: { edge: GraphEdge; graph: CharacterGraph; onScene?: Props['onScene'] }) {
  return <div>
    <h3>{graph.roles.get(edge.from)?.name} · {graph.roles.get(edge.to)?.name}</h3>
    {[...edge.scenes].map(id => <section key={id}>
      {onScene ? <button onClick={() => onScene(id)}>查看场次 {id} · {graph.scenes.get(id)?.name}</button>
        : <h4>{id} · {graph.scenes.get(id)?.name}</h4>}
      {edge.evidence.filter(e => e.sceneId === id).map((e, i) => <div key={i}>
        <h4>{graph.roles.get(e.from)?.name} → {graph.roles.get(e.to)?.name} · {e.label}</h4>
        <blockquote>{e.quote}</blockquote>
      </div>)}
      {edge.fragments.get(id)?.size ? <p>{[...edge.fragments.get(id)!].join('、')}</p> : null}
    </section>)}
  </div>
}

function GraphView({ graph, onScene, onAsset }: { graph: CharacterGraph } & Pick<Props, 'onScene' | 'onAsset'>) {
  const [mode, setMode] = useState<GraphMode>(graph.relations.length ? 'relations' : 'scene')
  const [selectedScene, setScene] = useState('')
  const scene = graph.scenes.has(selectedScene) ? selectedScene : ''
  const [focusedRole, setFocusedRole] = useState('')
  const [selection, setSelection] = useState<Selection>(null)
  const scopedRoles = useMemo(() => {
    if (!scene) return [...graph.roles.values()]
    const keys = new Set(graph.appearances.filter(a => a.sceneId === scene).map(a => a.roleKey))
    graph.relations.filter(r => r.sceneId === scene).forEach(r => { keys.add(r.from); keys.add(r.to) })
    return [...graph.roles.values()].filter(role => keys.has(role.key))
  }, [graph, scene])
  const scopeFocus = scopedRoles.some(r => r.key === focusedRole) ? focusedRole : (scopedRoles.length > 60 ? scopedRoles[0].key : '')
  const visible = useMemo(() => projectCharacterGraph(graph, mode, scene, scopeFocus), [graph, mode, scene, scopeFocus])
  const edge = selection && 'edge' in selection ? visible.edges.find(e => e.id === selection.edge) : undefined
  const role = visible.roles.find(r => selection && 'role' in selection && r.key === selection.role) || visible.roles[0]
  const uses = new Set(graph.appearances.filter(a => a.roleKey === role?.key && (!scene || a.sceneId === scene)).map(a => a.sceneId))
  const related = visible.edges.filter(e => e.from === role?.key || e.to === role?.key)
  const assets = (role && graph.assetsByRole.get(role.key) || []).filter(asset => !scene || asset.sceneIds.has(scene))
  if (!graph.roles.size) return <p className="drama-empty">工作稿中还没有登记人物。</p>
  return <section className="dr-character-graph" aria-label="人物关系">
    <div className="dr-graph-controls">
      <div className="drama-segments" aria-label="关系类型">{Object.entries(modes).map(([key, label]) =>
        <button key={key} aria-pressed={mode === key} onClick={() => { setMode(key as GraphMode); setSelection(null) }}>{label}</button>)}</div>
      <select aria-label="关系图场次" value={scene} onChange={e => { setScene(e.target.value); setSelection(null) }}>
        <option value="">全部场次</option>{[...graph.scenes.values()].map(s => <option key={s.id} value={s.id}>{s.id} · {s.name}</option>)}
      </select>
      <select aria-label="聚焦人物" value={scopeFocus} onChange={e => { setFocusedRole(e.target.value); setSelection({role:e.target.value}) }}>
        {scopedRoles.length <= 60 && <option value="">全部人物</option>}
        {scopedRoles.map(r => <option key={r.key} value={r.key}>{r.name}</option>)}
      </select>
    </div>
    <div className="dr-graph-body">
      <div>
        <p className="dr-graph-summary">{visible.roles.length} 位人物 · {visible.edges.length} 组{modes[mode]}</p>
        <Diagram key={JSON.stringify([scene, mode, scopeFocus])} graph={visible}
          selection={edge ? { edge: edge.id } : role ? { role: role.key } : null} select={setSelection} mode={mode} />
        {!visible.edges.length && <p className="dr-graph-summary">{mode === 'relations' ? '当前范围尚无附原文依据的剧情关系。' :
          mode === 'fragment' ? '当前范围没有两人共同出现的已标注片段。' : '当前范围没有两人共同出现的场次。'}</p>}
      </div>
      <aside aria-label="人物与关系详情">
        {edge ? <EdgeDetails graph={graph} edge={edge} onScene={onScene} /> : role && <>
          <h3>{role.name}</h3>{role.type && <p>{role.type}</p>}
          {uses.size > 0 && <section><h4>出现场次</h4><div className="dr-graph-items">{[...uses].map(id => onScene
            ? <button key={id} onClick={() => onScene(id)}>{id} · {graph.scenes.get(id)?.name}</button>
            : <span key={id}>{id} · {graph.scenes.get(id)?.name}</span>)}</div></section>}
          {assets.length > 0 && <section><h4>造型资产</h4><div className="dr-graph-items">{assets.map(a => onAsset
            ? <button key={a.id} onClick={() => onAsset(a.id)}>{a.name}</button> : <span key={a.id}>{a.name}</span>)}</div></section>}
          {related.length > 0 && <section><h4>{modes[mode]}</h4><div className="dr-graph-items">{related.map(e =>
            <button key={e.id} onClick={() => setSelection({ edge: e.id })}>{graph.roles.get(e.from === role.key ? e.to : e.from)?.name}
              {' · '}{mode === 'relations' ? [...new Set(e.evidence.map(x => x.label))].join('、') : e.scenes.size + ' 场'}</button>)}</div></section>}
        </>}
      </aside>
    </div>
  </section>
}

export function CharacterRelations({ raw, script, library, onScene, onAsset }: Props) {
  const result = useMemo(() => {
    try { return { graph: buildCharacterGraph(raw, library, script) } }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
  }, [raw, script, library])
  return result.graph ? <GraphView graph={result.graph} onScene={onScene} onAsset={onAsset} /> :
    <p role="alert" className="drama-notice">{result.error}</p>
}
