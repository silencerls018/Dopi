import type { Dispatch, SetStateAction } from 'react'
import { IconBox, IconBuildingSkyscraper, IconStack2, IconUser } from '@tabler/icons-react'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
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
    {image?.url ? <img loading="lazy" alt="" src={image.url} title={record?.selected ? '定稿图' : '暂选图'} /> : <Icon size={16} />}
  </span>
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
  return <>
    {overview ? <>
      <h3 className="drama-batch-section-title">待生成 {planned.length} 项</h3>
      <dl className="drama-batch-counts">
        {(['character', 'scene', 'prop'] as const).map(category => {
          const Icon = categoryIcons[category]
          return <div key={category}>
            <dt><Icon size={15} aria-hidden="true" />{category === 'character' ? '人物造型' : category === 'scene' ? '场景' : '道具'}</dt>
            <dd>{category === 'character' ? `${characterCount} 个角色 · ${planned.filter(asset => asset.category === category).length} 套` : planned.filter(asset => asset.category === category).length}</dd>
          </div>
        })}
      </dl>
      {finalizedCount > 0 && <small>已跳过 {finalizedCount} 项定稿素材。</small>}
    </> : <h3 className="drama-batch-section-title"><IconStack2 size={18} />本次资产</h3>}
    {(projectMissing || initialIds.length > 1 || !ids.length) && <details className="drama-batch-targets">
      <summary>选择资产（{ids.length} 项）</summary>
      {initialIds.length > 1 && <div className="drama-batch-selection-tools">
        <button type="button" disabled={sending || ids.length === initialIds.length} onClick={() => setIds(initialIds)}>全选</button>
        <button type="button" disabled={sending || !ids.length} onClick={() => setIds([])}>清空</button>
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
