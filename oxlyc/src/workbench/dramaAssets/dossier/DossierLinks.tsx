import { useMemo, useState } from 'react'
import { isBidirectionalRelation } from '../../../../electron/shared/drama/characterRelations'
import { includedProps } from '../../../../electron/shared/drama/productionRules'
import { characterContinuity } from '../characterContinuity'
import type { DramaLibrary } from '../model'
import { sceneLabel, type DossierCatalog, type DossierItem } from './dossierCatalog'

type Link = { name: string; label: string; assetId?: string; sceneId?: string; evidence: string }

function relationshipLinks(library: DramaLibrary, catalog: DossierCatalog, item: DossierItem) {
  const { entry, version } = item
  const links = new Map<string, Link>()
  const key = entry.roleKey
  if (key) {
    for (const relation of library.characterRelations ?? []) {
      if (relation.from !== key && relation.to !== key) continue
      const outgoing = relation.from === key
      const other = outgoing ? relation.to : relation.from
      const target = catalog.byRole.get(other)
      const name = target?.name || library.cast?.find(role => role.key === other)?.name
      if (!name) continue
      const { sceneId, label, quote } = relation
      const direction = isBidirectionalRelation(relation) ? '' : outgoing ? '→' : '←'
      const signature = JSON.stringify([other, direction, label])
      const evidence = sceneId + ' · ' + entry.name + ' ' + (direction || '↔') + ' ' + name + '\n' + quote
      const prior = links.get(signature)
      if (prior) {
        prior.evidence += '\n' + evidence
        continue
      }
      const match = target?.versions.find(v => v.scenes.includes(sceneId)) ?? target?.versions[0]
      links.set(signature, { name: direction ? direction + ' ' + name : name, label, assetId: match?.asset.id, sceneId, evidence })
    }
  }
  for (const name of includedProps(version.asset.id, library.assets)) {
    links.set('integrated:' + name, { name, label: '随图制作', evidence: name + '随当前造型或场景一起制作' })
  }
  for (const dep of version.asset.dependencies) {
    const target = dep.sourceId && catalog.byAsset.get(dep.sourceId)
    if (!target || target.entry === entry) continue
    links.set(target.version.asset.id, { name: target.entry.name, label: '参考图',
      assetId: target.version.asset.id, evidence: target.version.asset.name })
  }
  return links
}

function SceneNeighbors({ sceneId, item, catalog, onJump }: {
  sceneId: string
  item: DossierItem
  catalog: DossierCatalog
  onJump: (id: string, sceneId?: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const neighbors = (catalog.byScene.get(sceneId) ?? []).filter(other => other.version !== item.version)
  if (!neighbors.length) return <small>本场没有其他资产</small>
  return <>
    {(expanded ? neighbors : neighbors.slice(0, 4)).map(({ entry, version }) => {
      const label = entry.versions.length > 1 && version.label !== entry.name
        ? entry.name + ' · ' + version.label : entry.name
      return <button type="button" key={version.asset.id} title={label}
        onClick={() => onJump(version.asset.id, sceneId)}>{label}</button>
    })}
    {neighbors.length > 4 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起' : '全部 ' + neighbors.length + ' 项'}
    </button>}
  </>
}

export function DossierLinks({ item, library, catalog, sceneId, onScene, onJump }: {
  item: DossierItem
  library: DramaLibrary
  catalog: DossierCatalog
  sceneId: string
  onScene: (sceneId: string) => void
  onJump: (id: string, sceneId?: string) => void
}) {
  const { asset, scenes } = item.version
  const relationships = useMemo(() => relationshipLinks(library, catalog, item), [library, catalog, item])
  const continuity = useMemo(() => asset.category === 'character'
    ? characterContinuity(asset, library.assets) : [], [asset, library.assets])
  if (!relationships.size && !scenes.length && !continuity.length) return null
  return <footer className="dd-links">
    {!!relationships.size && <div className="dd-link-line">
      <strong>关系与关联</strong>
      {[...relationships].map(([key, { assetId, name, label, evidence, sceneId }]) => {
        const content = <>{name}<span>{label}</span></>
        return assetId ? <button key={key} type="button" title={evidence} onClick={() => onJump(assetId, sceneId)}>
          {content}
        </button> : <span key={key} title={evidence}>{content}</span>
      })}
    </div>}
    {!!scenes.length && <div className="dd-link-line">
      <strong>同场速查</strong>
      <select aria-label="同场速查" value={sceneId} onChange={event => onScene(event.currentTarget.value)}>
        {scenes.map(id => <option key={id} value={id}>{sceneLabel(id, catalog.scenes)}</option>)}
      </select>
      <SceneNeighbors key={sceneId} {...{ sceneId, item, catalog, onJump }} />
    </div>}
    {!!continuity.length && <details className="dd-continuity" key={asset.id}>
      <summary>出场与状态 · {continuity.length}</summary>
      {continuity.map(({ label, locations }) => <div key={label}>
        <span>{locations.map(({ sceneId: id, fragment }) => {
          const text = fragment ? id + ' · ' + fragment : id
          return <button type="button" key={text} title={text} aria-pressed={id === sceneId}
            onClick={() => onScene(id)}>{text}</button>
        })}</span>
        <span>{label}</span>
      </div>)}
    </details>}
  </footer>
}
