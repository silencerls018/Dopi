import { assetText } from './assetText'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconArrowLeft } from '@tabler/icons-react'
import type { DramaLibrary } from './model'
import type { LibraryDocument } from './librarySession'
import { sceneLabel } from './manualSceneChoice'
import { buildCharacterGraph, type CharacterGraph, type GraphMode } from './characterGraph'
import { focusedRelations } from './characterRelationIndex'
import { CharacterFocusMap } from './CharacterFocusMap'
import { CharacterOverview } from './CharacterOverview'
import { CharacterRelationDetails } from './CharacterRelationDetails'
import './CharacterRelations.css'

type Props = {
  raw?: Record<string, unknown>
  script?: string
  library?: DramaLibrary
  document?: LibraryDocument | null
  initialRole?: string
  onAsset?: (id: string) => void
  onScene?: (id: string) => void
}
type Position = { focus: string; other?: string; scene: string; mode: GraphMode }

function firstRole(graph: CharacterGraph, initialRole?: string) {
  if (initialRole && graph.roles.has(initialRole)) return initialRole
  const roles = [...graph.roles.values()]
  const linked = new Set(graph.relations.flatMap(r => [r.from, r.to]))
  const primary = linked.size ? roles.filter(role => linked.has(role.key)) : roles
  return (primary.find(role => role.type === '主角') ?? primary[0] ?? roles[0])?.key ?? ''
}

function RolePicker({ graph, scene, focus, onFocus }: {
  graph: CharacterGraph
  scene: string
  focus: string
  onFocus: (key: string) => void
}) {
  const roles = [...graph.roles.values()]
  const present = new Set<string>()
  if (scene) {
    for (const a of graph.appearances) if (a.sceneId === scene) present.add(a.roleKey)
    for (const r of graph.relations) if (r.sceneId === scene) {
      present.add(r.from)
      present.add(r.to)
    }
  }
  const choice = ({ key, name }: typeof roles[number]) => <option value={key} key={key}>{name}</option>
  return <select aria-label={assetText('聚焦人物')} value={focus} onChange={e => onFocus(e.target.value)}>
    {!present.size ? roles.map(choice) : <>
      <optgroup label={assetText('本场人物')}>{roles.filter(r => present.has(r.key)).map(choice)}</optgroup>
      {roles.length > present.size &&
        <optgroup label={assetText('其他人物')}>{roles.filter(r => !present.has(r.key)).map(choice)}</optgroup>}
    </>}
  </select>
}

function GraphView({ graph, initialRole, onScene, onAsset }:
  { graph: CharacterGraph } & Pick<Props, 'initialRole' | 'onScene' | 'onAsset'>) {
  const root = useRef<HTMLElement>(null)
  const defaultMode = graph.relations.length ? 'relations' : 'scene'
  const initial = useMemo(() => firstRole(graph, initialRole), [graph, initialRole])
  const [position, setPosition] = useState<Position>(() => ({ focus: initial, scene: '', mode: defaultMode }))
  const [history, setHistory] = useState<Position[]>([])
  const [overview, setOverview] = useState(false)
  const [showEvidence, setShowEvidence] = useState(0)
  const focus = graph.roles.has(position.focus) ? position.focus : initial
  const scene = graph.scenes.has(position.scene) ? position.scene : ''
  const mode = position.mode
  const pairs = useMemo(() => focusedRelations(graph, mode, scene, focus), [graph, mode, scene, focus])
  const selected = pairs.find(pair => pair.other === position.other) ?? pairs[0]
  const previous = history.findIndex(item => graph.roles.has(item.focus))
  const back = history[previous]
  const current = { mode, scene, focus, other: selected?.other }
  useLayoutEffect(() => {
    if (root.current) root.current.scrollTop = 0
  }, [overview, focus])

  function visit(key: string, partner?: string) {
    const next: Position = {
      focus: key,
      other: partner ?? (key === focus ? selected?.other : focus),
      mode: overview ? defaultMode : mode,
      scene: overview ? '' : scene,
    }
    if (key !== focus || next.mode !== mode || next.scene !== scene || partner) {
      setHistory(list => [current, ...list].slice(0, 40))
    }
    setPosition(next)
    setOverview(false)
  }
  function showPair(other: string) {
    setPosition({ ...current, other })
    // A click on the already selected link must also leave the look/scene tab.
    setShowEvidence(value => value + 1)
  }
  if (!graph.roles.size) return <p className="drama-empty">{assetText('工作稿中还没有登记人物。')}</p>
  return <section ref={root} className="dr-character-graph" aria-label={assetText('人物关系')}>
    <div className="dr-rel-bar">
      <div className="drama-segments" role="group" aria-label={assetText('关系视图')}>
        <button type="button" aria-pressed={!overview} onClick={() => setOverview(false)}>{assetText('人物聚焦')}</button>
        <button type="button" aria-pressed={overview} onClick={() => setOverview(true)}>{assetText('全剧总览')}</button>
      </div>
      {!overview && <>
        <div className="dr-rel-subject">
          <button type="button" aria-label={assetText('返回上一位人物')} disabled={!back}
            title={back ? assetText('返回 ') + graph.roles.get(back.focus)?.name : assetText('返回上一位人物')}
            onClick={() => { setPosition(back); setHistory(history.slice(previous + 1)) }}>
            <IconArrowLeft size={16} aria-hidden />
          </button>
          <RolePicker graph={graph} scene={scene} focus={focus} onFocus={visit} />
        </div>
        <div className="dr-rel-filter">
          <select aria-label={assetText('关系类型')} value={mode}
            onChange={e => setPosition({ ...current, mode: e.target.value as GraphMode })}>
            <option value="relations">{assetText('剧情关系')}</option>
            <optgroup label={assetText('共同出场')}>
              <option value="scene">{assetText('同场出现')}</option>
              <option value="fragment">{assetText('同片段出现')}</option>
            </optgroup>
          </select>
          <select aria-label={assetText('关系图场次')} value={scene}
            onChange={e => setPosition({ ...current, scene: e.target.value })}>
            <option value="">{assetText('全部场次')}</option>
            {[...graph.scenes.values()].map(s => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
          </select>
        </div>
      </>}
    </div>
    {overview ? <CharacterOverview graph={graph} focus={focus} onFocus={visit} /> :
      <div className="dr-rel-layout">
        <CharacterFocusMap key={JSON.stringify([focus, mode, scene])}
          {...{ graph, mode, scene, focus, pairs, selected }} onFocus={visit} onPair={showPair}
          onClear={() => setPosition({ ...current, scene: '' })} />
        <CharacterRelationDetails key={JSON.stringify([focus, selected?.other, mode, scene, showEvidence])}
          {...{ graph, mode, scene, focus, onScene, onAsset }} pair={selected} />
      </div>}
  </section>
}

export function CharacterRelations({ raw, script, library, document, initialRole, onScene, onAsset }: Props) {
  const result = useMemo(() => {
    try { return { graph: buildCharacterGraph(raw, library, script, document) } }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
  }, [raw, script, library, document])
  return result.graph ? <GraphView graph={result.graph} initialRole={initialRole} onScene={onScene} onAsset={onAsset} /> :
    <p role="alert" className="drama-notice">{result.error}</p>
}
