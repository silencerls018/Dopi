import { assetText } from './assetText'
import { IconCheck, IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { useState, type CSSProperties } from 'react'
import { CharacterAvatar } from './CharacterAvatar'
import type { CharacterGraph, GraphMode } from './characterGraph'
import type { RelationPair } from './characterRelationIndex'
import './characterFocusMap.css'

// The spokes terminate at portrait centers. Empty slots are removed symmetrically.
const positions = [
  [],
  [[86, 47]],
  [[12, 47], [88, 47]],
  [[18, 14], [18, 79], [88, 47]],
  [[18, 14], [18, 79], [82, 14], [82, 79]],
  [[18, 14], [12, 47], [18, 79], [82, 14], [82, 79]],
  [[18, 14], [12, 47], [18, 79], [82, 14], [88, 47], [82, 79]],
]
const pageSize = positions.length - 1
const point = (x: number, y: number): CSSProperties => ({ left: x + '%', top: y + '%' })

type Props = {
  graph: CharacterGraph
  mode: GraphMode
  scene: string
  focus: string
  pairs: RelationPair[]
  selected?: RelationPair
  onFocus: (roleKey: string) => void
  onPair: (roleKey: string) => void
  onClear: () => void
}

function Legend({ mode }: Pick<Props, 'mode'>) {
  if (mode !== 'relations') return <span>{assetText('虚线 ·')} {mode === 'scene' ? assetText('共同出现场次') : assetText('共同出现片段')}</span>
  return <div className="dr-rel-legend">
    <span data-tone="family">{assetText('亲属')}</span>
    <span data-tone="interaction">{assetText('互动')}</span>
    <span data-tone="conflict">{assetText('冲突')}</span>
  </div>
}

export function CharacterFocusMap({ graph, mode, scene, focus, pairs, selected, onFocus, onPair, onClear }: Props) {
  const [hover, setHover] = useState('')
  const start = Math.floor(Math.max(0, pairs.findIndex(pair => pair === selected)) / pageSize) * pageSize
  const visible = pairs.slice(start, start + pageSize)
  const layout = positions[visible.length]
  const center = graph.roles.get(focus)?.name
  const countLabel = mode === 'relations' ? assetText('直接关联') : assetText('共同出场')
  const highlighted = visible.some(p => p.other === hover) ? hover : ''
  return <section className="dr-focus-map" aria-label={assetText('人物聚焦图')}>
    <div className="dr-focus-stage" data-common={mode !== 'relations' || undefined}>
      <svg aria-hidden="true" className="dr-focus-lines">
        {visible.map(({ other, tone }, i) => {
          const [x, y] = layout[i]
          return <g key={other} data-tone={tone} data-active={selected?.other === other || undefined}
            data-dim={!!highlighted && other !== highlighted || undefined} onMouseEnter={() => setHover(other)}
            onMouseLeave={() => setHover('')} onClick={() => onPair(other)}>
            <line x1="50%" y1="47%" x2={x + '%'} y2={y + '%'} />
            <line x1="50%" y1="47%" x2={x + '%'} y2={y + '%'} className="dr-focus-target" />
          </g>
        })}
      </svg>
      <div className="dr-focus-center" data-role-key={focus} aria-live="polite">
        <CharacterAvatar graph={graph} roleKey={focus} scene={scene} />
        <div className="dr-focus-caption">
          <h3 title={center}>{center}</h3>
          <small>{countLabel} {pairs.length} {assetText('人')}</small>
        </div>
      </div>
      {visible.map(({ other, tone, label }, i) => {
        const [x, y] = layout[i]
        const fraction = y === 47 ? .54 : y < 47 ? .44 : .64
        const name = graph.roles.get(other)?.name
        const active = selected?.other === other
        return <div key={other} className="dr-focus-branch" data-tone={tone} data-active={active || undefined}
          data-dim={!!highlighted && other !== highlighted || undefined}
          onMouseEnter={() => setHover(other)} onMouseLeave={() => setHover('')}>
          <button type="button" className="dr-focus-node" data-role-key={other}
            style={point(x, y)} aria-label={assetText('聚焦人物 ') + name} title={assetText('以') + name + assetText('为中心查看关系')}
            onClick={() => onFocus(other)}>
            <CharacterAvatar graph={graph} roleKey={other} scene={scene} />
            <span className="dr-focus-caption" title={name}>{name}</span>
          </button>
          <button type="button" className="dr-focus-link" aria-pressed={active}
            aria-label={assetText('查看与') + name + assetText('的关系依据 · ') + label} title={name + ' · ' + label}
            style={point(50 + (x - 50) * fraction, 47 + (y - 47) * fraction)} onClick={() => onPair(other)}>
            {active && <IconCheck size={14} stroke={2} aria-hidden />}
            <span>{label}</span>
          </button>
        </div>
      })}
      {!pairs.length && <div className="dr-focus-empty">
        <span>{scene ? assetText('本场') : assetText('当前人物')}{assetText('暂无')}{mode === 'relations' ? assetText('剧情关系记录') :
          mode === 'scene' ? assetText('同场人物') : assetText('共同出现的已标注片段')}</span>
        {scene && <button type="button" onClick={onClear}>{assetText('查看全部场次')}</button>}
      </div>}
    </div>
    <footer className="dr-focus-footer">
      <Legend mode={mode} />
      {pairs.length > pageSize && <div className="dr-focus-pager">
        <label>
          <span>{start + 1}–{start + visible.length} / {pairs.length} {assetText('人')}</span>
          <IconChevronRight size={14} aria-hidden />
          <select aria-label={assetText('快速查看关联人物')} value={selected?.other}
            onChange={e => onPair(e.target.value)}>
            {pairs.map(p => <option key={p.other} value={p.other}>{graph.roles.get(p.other)?.name} · {p.label}</option>)}
          </select>
        </label>
        <button type="button" disabled={!start} aria-label={assetText('上一页人物')}
          onClick={() => onPair(pairs[start - pageSize].other)}><IconChevronLeft size={16} aria-hidden /></button>
        <button type="button" disabled={start + pageSize >= pairs.length} aria-label={assetText('下一页人物')}
          onClick={() => onPair(pairs[start + pageSize].other)}><IconChevronRight size={16} aria-hidden /></button>
      </div>}
    </footer>
  </section>
}
