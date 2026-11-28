import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import type { CharacterGroup } from './characterLooks'
import { continuityLabel } from './characterContinuity'
import type { DramaGenerationPlan } from './generation'
import { dramaReferenceInputs, type DramaReferenceOverrides } from './generationReferences'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'

type ScopeRow = { asset: DramaAsset; title: string; scenes: string[]; states: string[]; sources: string[]; checkPortrait: boolean }
type ScopeGroup = { key: string; title: string; character: boolean; rows: ScopeRow[] }

export function groupProjectGenerationScope(doc: LibraryDocument, characters: CharacterGroup[], ids: Iterable<string>,
  references: DramaReferenceOverrides, outfits: DramaReferenceOverrides): ScopeGroup[] {
  const included = new Set(ids)
  function row(asset: DramaAsset, character?: CharacterGroup, scenes?: string[]): ScopeRow {
    const record = doc.generation[asset.id]
    const replay = record?.status === 'running' && !!record.runId
    const inputs = dramaReferenceInputs(asset, doc.generation, references, outfits)
    const hasPortrait = inputs.some(input => input.role !== 'outfit' &&
      (input.pinned || character?.looks.some(look => look.asset.id === input.sourceId)))
    const title = character ? asset.variant || asset.name : asset.name
    return { asset, title, scenes: scenes?.length ? scenes : [...new Set(asset.usages.map(use => use.sceneId).filter(Boolean))],
      states: [...new Set([...asset.states.map(state => state.label), ...(character ? asset.usages.map(use => use.state) : [])].map(continuityLabel).filter(Boolean))],
      sources: replay ? ['续接原任务，沿用原参考图'] : inputs.map(input => (input.role === 'outfit' ? '服装：' : '参考：') + input.sourceName),
      checkPortrait: !!character && character.looks.length > 1 && !replay && !hasPortrait }
  }
  const groups: ScopeGroup[] = []
  for (const character of characters) {
    const looks = character.looks.filter(look => included.has(look.asset.id))
    if (looks.length) groups.push({ key: character.key, title: character.name, character: true,
      rows: looks.map(look => row(look.asset, character, look.episodes.flatMap(ep => ep.scenes.map(scene => scene.id)))) })
  }
  for (const category of ['scene', 'prop'] as const) {
    const rows = doc.library.assets.filter(asset => included.has(asset.id) && isProductionAsset(asset) && asset.category === category).map(asset => row(asset))
    if (rows.length) groups.push({ key: category, title: category === 'scene' ? '场景' : '道具', character: false, rows })
  }
  return groups
}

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
