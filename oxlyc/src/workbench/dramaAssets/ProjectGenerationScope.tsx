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
      <h4>{group.title} <small>{group.rows.length}{group.character ? ' 套造型' : ' 项'}</small></h4>
      <ul>{group.rows.map(({ asset, title, scenes, states, sources, checkPortrait }) => {
        const sequence = wave.get(asset.id)
        const status = sequence ? (!chosen.has(asset.id) ? '自动加入的上游素材' : plan.waves.length > 1 ? '第 ' + sequence + ' 批生成' : '本批生成')
          : blocked.get(asset.id) || (paused.has(asset.id) ? '等待选定底图' : chosen.has(asset.id) ? '已跳过' : '')
        return <li key={asset.id}>
          {onSelect ? <label className="drama-check"><input type="checkbox" disabled={disabled} checked={chosen.has(asset.id)}
            onChange={e => onSelect(asset.id, e.target.checked)} />{title}</label> : <strong>{title}</strong>}
          {status && <small>{status}</small>}
          {scenes.length > 0 && <p>场次 {scenes.join('、')}</p>}
          {states.length > 0 && <p>状态 {states.join('、')}</p>}
          {(sources.length > 0 || checkPortrait) && <p>{[...sources, ...(checkPortrait ? ['未指定同角色底图'] : [])].join(' · ')}</p>}
        </li>
      })}</ul>
    </section>)}
  </div>
}
