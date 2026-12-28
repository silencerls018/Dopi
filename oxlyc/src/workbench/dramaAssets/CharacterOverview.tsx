import { assetText } from './assetText'
import { useMemo, useState } from 'react'
import { IconLayoutGrid, IconListTree } from '@tabler/icons-react'
import { CharacterAvatar } from './CharacterAvatar'
import { CharacterNetwork } from './CharacterNetwork'
import { overviewRelations } from './characterRelationIndex'
import type { CharacterGraph } from './characterGraph'

function castGroups(graph: CharacterGraph) {
  const groups = new Map<string, string[]>()
  const roles = Array.from(graph.roles.values())
  const byFaction = roles.some(role => role.faction?.trim())
  for (const role of roles) {
    const group = byFaction ? role.faction?.trim() || assetText('未分阵营') : role.type?.trim() || assetText('其他人物')
    const members = groups.get(group) ?? []
    members.push(role.key)
    groups.set(group, members)
  }
  return [...groups]
}

export function CharacterOverview({ graph, focus, onFocus }: {
  graph: CharacterGraph
  focus: string
  onFocus: (key: string, other?: string) => void
}) {
  const [network, setNetwork] = useState(false)
  const [hovered, setHovered] = useState('')
  const [keyboard, setKeyboard] = useState('')
  const groups = useMemo(() => castGroups(graph), [graph])
  const index = useMemo(() => overviewRelations(graph), [graph])
  const preview = hovered || keyboard
  const links = useMemo(() => new Map(index.get(preview)?.map(pair => [pair.other, pair])), [index, preview])
  const count = Array.from(index.values()).reduce((sum, rows) => sum + rows.length, 0) / 2
  return <div className="dr-rel-overview">
    <div className="dr-rel-overview-head">
      <span>{graph.roles.size} {assetText('位人物 ·')} {count} {assetText('对剧情关系')}</span>
      {count > 0 && <button type="button" onClick={() => {
        setNetwork(!network)
        setHovered('')
        setKeyboard('')
      }}>
        {network ? <IconLayoutGrid size={16} aria-hidden /> : <IconListTree size={16} aria-hidden />}
        {network ? assetText('分组查看') : assetText('查看连线图')}
      </button>}
    </div>
    {network && count > 0 ? <CharacterNetwork source={graph} focus={focus} onFocus={onFocus} /> :
      <div className="dr-rel-directory">
        {groups.map(([group, members]) => <section key={group}>
          <h3>{group}<small>{members.length}</small></h3>
          <div className="dr-rel-members">
            {members.map(key => {
              const pair = links.get(key)
              const role = graph.roles.get(key)!
              const total = index.get(key)?.length ?? 0
              return <button key={key} type="button" data-tone={pair?.tone} data-role-key={key}
                aria-label={assetText('聚焦人物 ') + role.name} aria-current={(preview || focus) === key ? 'true' : undefined}
                data-muted={!!preview && preview !== key && !pair || undefined}
                onMouseEnter={() => setHovered(key)} onMouseLeave={() => setHovered('')}
                onFocus={() => setKeyboard(key)} onBlur={() => setKeyboard('')}
                onClick={() => onFocus(key)}>
                <CharacterAvatar graph={graph} roleKey={key} />
                <span>{role.name}<small>{pair?.label || (total ? assetText('直接关联 ') + total + assetText(' 人') : assetText('暂无剧情关系'))}</small></span>
              </button>
            })}
          </div>
        </section>)}
      </div>}
  </div>
}
