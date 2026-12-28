import { assetText } from './assetText'
import { useState, type ReactNode } from 'react'
import { IconArrowUpRight, IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { isBidirectionalRelation, type CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import { CharacterAvatar } from './CharacterAvatar'
import { portraitStatus } from './characterGraphAssets'
import type { CharacterGraph, GraphMode } from './characterGraph'
import { roleScenes, type RelationPair } from './characterRelationIndex'
import { sceneLabel } from './manualSceneChoice'
import './characterRelationDetails.css'

type Props = {
  graph: CharacterGraph
  focus: string
  pair?: RelationPair
  mode: GraphMode
  scene: string
  onScene?: (id: string) => void
  onAsset?: (id: string) => void
}
type SceneProps = Pick<Props, 'graph' | 'onScene'>
const tabs = { get pair() { return assetText('关系依据') }, get appearances() { return assetText('出现场次') }, get looks() { return assetText('造型') } } as const

function SceneName({ graph, onScene, id }: SceneProps & { id: string }) {
  const scene = graph.scenes.get(id)
  const label = scene ? sceneLabel(scene) : id
  if (!onScene || !scene) return <span className="dr-rd-scene">{label}</span>
  return <button type="button" className="dr-rd-scene" onClick={() => onScene(id)} aria-label={assetText('查看场次 ') + label}>
    <span>{label}</span><IconArrowUpRight aria-hidden size={14} stroke={1.5} />
  </button>
}

function Pages<T>({ rows, title, pageSize, render }: {
  rows: T[]
  title: ReactNode
  pageSize: number
  render: (row: T, index: number) => ReactNode
}) {
  const [current, setCurrent] = useState(0)
  const pages = Math.ceil(rows.length / pageSize)
  const page = Math.min(current, Math.max(0, pages - 1))
  const start = page * pageSize
  return <>
    <div className="dr-rd-tools">
      {title}
      {pages > 1 && <div className="dr-rd-pager">
        <span aria-live="polite">{start + 1}–{Math.min(rows.length, start + pageSize)} / {rows.length}</span>
        <button type="button" aria-label={assetText('上一页详情')} disabled={!page} onClick={() => setCurrent(page - 1)}>
          <IconChevronLeft aria-hidden size={16} stroke={1.5} />
        </button>
        <button type="button" aria-label={assetText('下一页详情')} disabled={page + 1 >= pages} onClick={() => setCurrent(page + 1)}>
          <IconChevronRight aria-hidden size={16} stroke={1.5} />
        </button>
      </div>}
    </div>
    <div className="dr-rd-rows" key={page}>{rows.slice(start, start + pageSize).map(render)}</div>
  </>
}

// A compact excerpt keeps both ends of the timeline and favours a shared
// relationship in between. The complete ordered evidence stays available.
function excerpts(rows: CharacterRelation[]) {
  // One paragraph can support multiple actions. Only deduplicate the preview.
  const seen = new Set<string>()
  const distinct = rows.filter(row => {
    const key = JSON.stringify([row.sceneId, row.quote.trim()])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (distinct.length <= 3) return distinct
  const middle = distinct.slice(1, -1).find(isBidirectionalRelation) ?? distinct[Math.floor(distinct.length / 2)]
  return [distinct[0], middle, distinct[distinct.length - 1]]
}

function Evidence({ graph, onScene, rows }: SceneProps & { rows: CharacterRelation[] }) {
  const [expanded, setExpanded] = useState(false)
  const hasMore = rows.length > 3
  const preview = hasMore && !expanded
  const title = <>
    {!expanded && <strong>{preview ? assetText('情节摘选') : assetText('剧情原文')}</strong>}
    {hasMore && <button type="button" className="dr-rd-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {preview ? assetText('全部 ') + rows.length + assetText(' 条') : assetText('返回摘选')}
      {preview && <IconChevronRight aria-hidden size={14} stroke={1.5} />}
    </button>}
  </>
  return <Pages rows={preview ? excerpts(rows) : rows} title={title} pageSize={3}
    render={(row, index) => <article className="dr-rd-event" key={index}>
      <SceneName graph={graph} onScene={onScene} id={row.sceneId} />
      <h4>{row.label}</h4>
      {!preview && <div className="dr-rd-direction">
        {graph.roles.get(row.from)?.name}{isBidirectionalRelation(row) ? ' ↔ ' : ' → '}{graph.roles.get(row.to)?.name}
      </div>}
      <blockquote>{row.quote}</blockquote>
    </article>} />
}

function Scenes({ graph, onScene, ids, fragments, title }: SceneProps & {
  ids: string[]
  fragments?: Map<string, Set<string>>
  title: string
}) {
  return <Pages rows={ids} title={<strong>{title}</strong>} pageSize={6} render={id => {
    const parts = fragments?.get(id)
    return <div className="dr-rd-row" key={id}>
      <SceneName graph={graph} onScene={onScene} id={id} />
      {!!parts?.size && <small>{[...parts].join(' · ')}</small>}
    </div>
  }} />
}

function RoleDetails({ graph, focus, scene, onAsset, onScene, tab }: Props & { tab: 'appearances' | 'looks' }) {
  const inScope = (id: string) => !scene || scene === id
  if (tab === 'appearances') {
    const ids = roleScenes(graph, focus).filter(inScope)
    if (!ids.length) return <p className="dr-rd-empty">{scene ? assetText('本场未登记该人物出场。') : assetText('暂无出场记录。')}</p>
    const fragments = new Map<string, Set<string>>()
    for (const row of graph.appearances) {
      if (row.roleKey !== focus || !row.fragment || !inScope(row.sceneId)) continue
      const names = fragments.get(row.sceneId) ?? new Set<string>()
      names.add(row.fragment)
      fragments.set(row.sceneId, names)
    }
    return <Scenes graph={graph} onScene={onScene} ids={ids} fragments={fragments}
      title={scene ? assetText('当前场次') : assetText('共 ') + ids.length + assetText(' 场')} />
  }
  const looks = (graph.assetsByRole.get(focus) ?? []).filter(a => !scene || a.sceneIds.has(scene))
  if (!looks.length) return <p className="dr-rd-empty">{scene ? assetText('本场暂无造型资产。') : assetText('暂无造型资产。')}</p>
  return <Pages rows={looks} title={<strong>{scene ? assetText('本场造型') : assetText('造型资产')} · {looks.length}</strong>}
    pageSize={5} render={asset => {
      const content = <>
        <span>{asset.name}</span>
        <small>{portraitStatus(asset)}{!scene && !!asset.sceneIds.size && ' · ' + asset.sceneIds.size + assetText(' 场')}</small>
      </>
      return onAsset && asset.inLibrary
        ? <button type="button" key={asset.id} className="dr-rd-row" onClick={() => onAsset(asset.id)}>{content}</button>
        : <div key={asset.id} className="dr-rd-row">{content}</div>
    }} />
}

function PairDetails({ pair, graph, onScene, mode }: Props) {
  if (!pair) {
    const empty = { relations: assetText('暂无剧情关系依据。'), scene: assetText('暂无共同出场记录。'), fragment: assetText('暂无共同出现的片段。') }
    return <p className="dr-rd-empty">{empty[mode]}</p>
  }
  if (mode !== 'relations') {
    const title = mode === 'fragment' ? assetText('同片段出现 · ') + pair.label : assetText('同场出现 · ') + pair.scenes.length + assetText(' 场')
    return <Scenes graph={graph} onScene={onScene} ids={pair.scenes} title={title}
      fragments={mode === 'fragment' ? pair.fragments : undefined} />
  }
  return <>
    <div className="dr-rd-summary">
      {!/^\d+ 条$/u.test(pair.label) && <b title={pair.sourceIntro}>{pair.label}</b>}
      <span>{pair.scenes.length} {assetText('场 ·')} {pair.evidence.length} {assetText('条依据')}</span>
    </div>
    <Evidence graph={graph} onScene={onScene} rows={pair.evidence} />
  </>
}

export function CharacterRelationDetails(props: Props) {
  const { graph, focus, pair, scene } = props
  const [tab, setTab] = useState<keyof typeof tabs>(() => {
    if (pair) return 'pair'
    const appeared = graph.appearances.some(a => a.roleKey === focus && (!scene || a.sceneId === scene))
    const hasLook = graph.assetsByRole.get(focus)?.some(a => !scene || a.sceneIds.has(scene))
    return !appeared && hasLook ? 'looks' : 'appearances'
  })
  const role = graph.roles.get(focus)
  const other = tab === 'pair' && pair ? graph.roles.get(pair.other) : undefined
  const heading = [role?.name, other?.name].filter(Boolean).join(' · ')
  return <aside className="dr-rel-details" aria-label={assetText('人物与关系详情')} data-tone={other ? pair?.tone : undefined}>
    <div className="dr-rd-tabs" role="group" aria-label={assetText('详情分类')}>
      {(Object.keys(tabs) as Array<keyof typeof tabs>).map(key => <button key={key} type="button"
        aria-pressed={tab === key} onClick={() => setTab(key)}>{tabs[key]}</button>)}
    </div>
    <div className="dr-rd-content">
      <div className="dr-rd-heading" aria-live="polite">
        <div className="dr-rd-avatars">
          <CharacterAvatar graph={graph} roleKey={focus} scene={scene} />
          {other && <CharacterAvatar graph={graph} roleKey={other.key} scene={scene} />}
        </div>
        <div>
          <h3 title={heading}>{heading}</h3>
          {!other && role?.type && <small>{role.type}</small>}
        </div>
      </div>
      {tab === 'pair' ? <PairDetails {...props} /> : <RoleDetails key={tab} {...props} tab={tab} />}
    </div>
  </aside>
}
