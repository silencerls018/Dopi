import { assetIssue, assetText } from './assetText'
import type { Dispatch, SetStateAction } from 'react'
import { IconBox, IconBuildingSkyscraper, IconStack2, IconUser } from '@tabler/icons-react'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { missingImageScope } from '../../../electron/shared/drama/missingImages'
import type { DramaAsset } from './model'
import type { LibraryDocument } from './librarySession'
import type { DramaGenerationPlan } from './generation'
import type { ScopeGroup } from './generationScopeGroups'
import { ProjectGenerationScope } from './ProjectGenerationScope'

const categoryIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
export function BatchAssetThumb({ asset, doc }: { asset: DramaAsset; doc: LibraryDocument }) {
  const record = doc.generation[asset.id]
  const image = record?.selected || record?.provisional
  const Icon = categoryIcons[asset.category]
  return <span className="drama-batch-thumb" aria-hidden="true" data-drama-preview-src={image?.url} data-drama-preview-label={asset.name} data-drama-preview-asset={asset.id}>
    {image?.url ? <img loading="lazy" alt="" src={image.url} title={record?.selected ? assetText('定稿图') : assetText('暂选图')} /> : <Icon size={16} />}
  </span>
}

type PlanProps = { doc: LibraryDocument; byId: ReadonlyMap<string, DramaAsset>; plan: DramaGenerationPlan; overview: boolean }

export function GenerationIssues({ byId, plan, overview = false }: Omit<PlanProps, 'doc' | 'overview'> & { overview?: boolean }) {
  if (!plan.blocked.length) return null
  const issues = <ul className="drama-batch-issues">
    {plan.blocked.map(item => <li key={item.id}>{byId.get(item.id)?.name} · {assetIssue(item.reason)}</li>)}
  </ul>
  return overview ? <details className="drama-batch-targets">
    <summary>{plan.blocked.length} {assetText('项暂不能生成 · 查看原因')}</summary>{issues}
  </details> : issues
}

export function GenerationWaves({ doc, byId, plan, overview }: PlanProps) {
  if (plan.waves.length <= 1) return null
  const waves = plan.waves.map((wave, i) => (
    <div key={i} className="drama-batch-wave">
      <h3>{i === 0 ? assetText('先制作') : assetText('第 ') + (i + 1) + assetText(' 批 · 参考图就绪后')}</h3>
      <ul>{wave.map(id => <li key={id}><BatchAssetThumb asset={byId.get(id)!} doc={doc} />{byId.get(id)?.name}</li>)}</ul>
    </div>
  ))
  return overview ? <details className="drama-batch-targets">
    <summary>{assetText('生成顺序（')}{plan.waves.length} {assetText('批）')}</summary>{waves}
  </details> : waves
}

export function GenerationTargets({ doc, byId, overview, projectMissing, sending, scopeGroups, plan, planned, initialIds, ids, setIds }: {
  doc: LibraryDocument
  byId: ReadonlyMap<string, DramaAsset>
  overview: boolean
  projectMissing: boolean
  sending: boolean
  scopeGroups: ScopeGroup[]
  plan: DramaGenerationPlan
  planned: DramaAsset[]
  initialIds: string[]
  ids: string[]
  setIds: Dispatch<SetStateAction<string[]>>
}) {
  const plannedSet = new Set(planned.map(asset => asset.id))
  const characterCount = scopeGroups.filter(group => group.character && group.rows.some(row => plannedSet.has(row.asset.id))).length
  const finalizedCount = overview ? doc.library.assets.filter(asset => isProductionAsset(asset) && doc.generation[asset.id]?.selected?.url).length : 0
  const skipped = overview && missingImageScope(doc)
  return <>
    {overview ? <>
      <h3 className="drama-batch-section-title">{assetText('待生成')} {planned.length} {assetText('项')}</h3>
      <dl className="drama-batch-counts">
        {(['character', 'scene', 'prop'] as const).map(category => {
          const Icon = categoryIcons[category]
          return <div key={category}>
            <dt><Icon size={15} aria-hidden="true" />{category === 'character' ? assetText('人物造型') : category === 'scene' ? assetText('场景') : assetText('道具')}</dt>
            <dd>{category === 'character' ? assetText('{0} 个角色 · {1} 套', characterCount, planned.filter(asset => asset.category === category).length) : planned.filter(asset => asset.category === category).length}</dd>
          </div>
        })}
      </dl>
      {finalizedCount > 0 && <small>{assetText('已跳过')} {finalizedCount} {assetText('项定稿素材。')}</small>}
      {skipped && skipped.preservedCount > finalizedCount && <small>{assetText('已保留')} {skipped.preservedCount - finalizedCount} {assetText('项已有候选图或暂用图的素材。')}</small>}
      {skipped && skipped.pendingCount > 0 && <small>{assetText('已跳过')} {skipped.pendingCount} {assetText('项已有任务的素材。')}</small>}
      {skipped && skipped.reviewCount > 0 && <small>{assetText('另有')} {skipped.reviewCount} {assetText('项需先核对身份。')}</small>}
    </> : <h3 className="drama-batch-section-title"><IconStack2 size={18} />{assetText('本次资产')}</h3>}
    {(projectMissing || initialIds.length > 1 || !ids.length) && <details className="drama-batch-targets">
      <summary>{assetText('选择资产（')}{ids.length} {assetText('项）')}</summary>
      {initialIds.length > 1 && <div className="drama-batch-selection-tools">
        <button type="button" disabled={sending || ids.length === initialIds.length} onClick={() => setIds(initialIds)}>{assetText('全选')}</button>
        <button type="button" disabled={sending || !ids.length} onClick={() => setIds([])}>{assetText('清空')}</button>
      </div>}
      {overview ? <ProjectGenerationScope groups={scopeGroups} plan={plan} selected={ids} disabled={sending}
        onSelect={(id, checked) => setIds(old => checked ? [...old, id] : old.filter(other => other !== id))} /> : <div className="drama-batch-checklist">
      {initialIds.map((id) => byId.has(id) && (
        <label className="drama-check" key={id}>
          <input
            type="checkbox"
            disabled={sending}
            checked={ids.includes(id)}
            onChange={(e) => setIds((old) => (e.target.checked ? [...old, id] : old.filter((x) => x !== id)))}
          />
          <BatchAssetThumb asset={byId.get(id)!} doc={doc} />{byId.get(id)?.name}
        </label>
      ))}
      </div>}
    </details>}
  </>
}
