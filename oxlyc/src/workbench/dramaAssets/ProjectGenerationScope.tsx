import { assetIssue, assetText } from './assetText'
import type { DramaGenerationPlan } from './generation'
import type { ScopeGroup } from './generationScopeGroups'

export function ProjectGenerationScope({ groups, plan, selected, onSelect, disabled }: {
  groups: ScopeGroup[]; plan: DramaGenerationPlan; selected: readonly string[]
  onSelect?: (id: string, checked: boolean) => void; disabled?: boolean
}) {
  const chosen = new Set(selected)
  const wave = new Map(plan.waves.flatMap((ids, index) => ids.map(id => [id, index + 1] as const)))
  const paused = new Set(plan.pausedIds)
  const blocked = new Map(plan.blocked.map(item => [item.id, item.reason]))
  return <div className="drama-project-scope">
    {groups.map(group => <section key={group.key}>
      <h4>{group.character ? group.title : assetText(group.key === 'scene' ? '场景' : '道具')} <small>{group.character
        ? group.rows.length === 1 ? assetText('1 套造型') : assetText('{0} 套造型', group.rows.length)
        : group.rows.length === 1 ? assetText('1 项') : assetText('{0} 项', group.rows.length)}</small></h4>
      <ul>{group.rows.map(({ asset, title, scenes, states, sources, checkPortrait }) => {
        const sequence = wave.get(asset.id)
        const status = sequence ? (!chosen.has(asset.id) ? assetText('自动加入的上游素材') : plan.waves.length > 1 ? assetText('第 {0} 批生成', sequence) : assetText('本批生成'))
          : assetIssue(blocked.get(asset.id)) || (paused.has(asset.id) ? assetText('等待选定底图') : chosen.has(asset.id) ? assetText('已跳过') : '')
        return <li key={asset.id}>
          {onSelect ? <label className="drama-check"><input type="checkbox" disabled={disabled} checked={chosen.has(asset.id)}
            onChange={e => onSelect(asset.id, e.target.checked)} />{title}</label> : <strong>{title}</strong>}
          {status && <small>{status}</small>}
          {scenes.length > 0 && <p>{assetText('场次')} {scenes.join(assetText('、'))}</p>}
          {states.length > 0 && <p>{assetText('状态')} {states.join(assetText('、'))}</p>}
          {(sources.length > 0 || checkPortrait) && <p>{[...sources.map(sourceLabel), ...(checkPortrait ? [assetText('未指定同角色底图')] : [])].join(' · ')}</p>}
        </li>
      })}</ul>
    </section>)}
  </div>
}

function sourceLabel(source: string) {
  if (source.startsWith('服装：')) return assetText('服装：{0}', source.slice(3))
  if (source.startsWith('参考：')) return assetText('参考：{0}', source.slice(3))
  return source === '续接原任务，沿用原参考图' ? assetText(source) : source
}
