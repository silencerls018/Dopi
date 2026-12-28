import { assetText } from '../assetText'
import { IconChevronRight } from '@tabler/icons-react'
import { useMemo, useState } from 'react'
import { includedProps } from '../../../../electron/shared/drama/productionRules'
import { characterContinuity } from '../characterContinuity'
import type { DramaLibrary } from '../model'
import { sceneLabel, type DossierCatalog, type DossierItem } from './dossierCatalog'

type Link = { name: string; label: string; assetId?: string; evidence: string }
type Jump = (id: string, sceneId?: string) => void
const previewLimit = 4

function relatedPeople(library: DramaLibrary, catalog: DossierCatalog, roleKey?: string) {
  const scenesByPeer = new Map<string, Set<string>>()
  if (!roleKey) return []
  for (const { from, to, sceneId } of library.characterRelations ?? []) {
    const other: string | undefined = from === roleKey ? to : to === roleKey ? from : undefined
    if (!other || other === roleKey) continue
    const scenes = scenesByPeer.get(other) ?? new Set<string>()
    scenes.add(sceneId)
    scenesByPeer.set(other, scenes)
  }
  const names = new Map(library.cast?.map(role => [role.key, role.name]))
  return [...scenesByPeer].flatMap(([key, scenes]) => {
    const entry = catalog.byRole.get(key)
    const name = entry?.name || names.get(key)
    return name ? [{ key, name, entry, scenes }] : []
  }).sort((a, b) => b.scenes.size - a.scenes.size)
}

function RelatedPeople({ people, sceneId, onJump, openGraph }: {
  people: ReturnType<typeof relatedPeople>
  sceneId: string
  onJump: Jump
  openGraph?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  return <div className="dd-link-line dd-people" data-expanded={expanded}>
    {openGraph ? <button type="button" className="dd-graph-link" aria-label={assetText('查看当前人物关系')} onClick={openGraph}>
      {assetText('人物关系')}<IconChevronRight size={16} aria-hidden />
    </button> : <strong>{assetText('关联人物')}</strong>}
    {(expanded ? people : people.slice(0, previewLimit)).map(({ key, name, entry, scenes }) => {
      if (!entry) return <span key={key} className="dd-peer" title={name}>{name}</span>
      // Prefer the look worn in the current shared scene, then another documented encounter.
      const shared = scenes.has(sceneId) && entry.scenes.includes(sceneId)
        ? sceneId : entry.scenes.find(id => scenes.has(id))
      const target = entry.versions.find(v => shared && v.scenes.includes(shared)) ?? entry.versions[0]
      return <button type="button" className="dd-peer" key={key} title={name}
        onClick={() => onJump(target.asset.id, shared)}>{name}</button>
    })}
    {people.length > 1 && <button type="button" className="dd-more-people"
      data-short={people.length <= previewLimit} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? assetText('收起') : assetText('全部 ') + people.length + assetText(' 人')}
    </button>}
  </div>
}

function linkedAssets(library: DramaLibrary, catalog: DossierCatalog, item: DossierItem) {
  const { entry, version } = item
  const links = new Map<string, Link>()
  for (const name of includedProps(version.asset.id, library.assets)) {
    links.set('integrated:' + name, { name, label: assetText('随图制作'), evidence: name + assetText('随当前造型或场景一起制作') })
  }
  for (const dep of version.asset.dependencies) {
    const target = dep.sourceId && catalog.byAsset.get(dep.sourceId)
    if (!target || target.entry === entry) continue
    links.set(target.version.asset.id, { name: target.entry.name, label: assetText('参考图'),
      assetId: target.version.asset.id, evidence: target.version.asset.name })
  }
  return links
}

function SceneNeighbors({ sceneId, item, catalog, onJump }: {
  sceneId: string
  item: DossierItem
  catalog: DossierCatalog
  onJump: Jump
}) {
  const [expanded, setExpanded] = useState(false)
  const neighbors = (catalog.byScene.get(sceneId) ?? []).filter(other => other.version !== item.version)
  if (!neighbors.length) return <small>{assetText('本场没有其他资产')}</small>
  return <>
    {(expanded ? neighbors : neighbors.slice(0, 4)).map(({ entry, version }) => {
      const label = entry.versions.length > 1 && version.label !== entry.name
        ? entry.name + ' · ' + version.label : entry.name
      return <button type="button" key={version.asset.id} title={label}
        onClick={() => onJump(version.asset.id, sceneId)}>{label}</button>
    })}
    {neighbors.length > 4 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? assetText('收起') : assetText('全部 ') + neighbors.length + assetText(' 项')}
    </button>}
  </>
}

export function DossierLinks({ item, library, catalog, sceneId, onScene, onJump, onRelations }: {
  item: DossierItem
  library: DramaLibrary
  catalog: DossierCatalog
  sceneId: string
  onScene: (sceneId: string) => void
  onJump: Jump
  onRelations?: (roleKey: string) => void
}) {
  const { asset, scenes } = item.version
  const { roleKey } = item.entry
  const people = useMemo(() => relatedPeople(library, catalog, roleKey), [library, catalog, roleKey])
  const links = useMemo(() => linkedAssets(library, catalog, item), [library, catalog, item])
  const continuity = useMemo(() => asset.category === 'character'
    ? characterContinuity(asset, library.assets) : [], [asset, library.assets])
  if (!people.length && !links.size && !scenes.length && !continuity.length) return null
  return <footer className="dd-links">
    {!!people.length && <RelatedPeople key={roleKey} people={people} sceneId={sceneId} onJump={onJump}
      openGraph={roleKey && onRelations ? () => onRelations(roleKey) : undefined} />}
    {!!links.size && <div className="dd-link-line">
      <strong>{assetText('关联资产')}</strong>
      {[...links].map(([key, { assetId, name, label, evidence }]) => {
        const content = <>{name}<span>{label}</span></>
        return assetId ? <button key={key} type="button" title={evidence} onClick={() => onJump(assetId)}>
          {content}
        </button> : <span key={key} title={evidence}>{content}</span>
      })}
    </div>}
    {!!scenes.length && <div className="dd-link-line">
      <strong>{assetText('同场速查')}</strong>
      <select aria-label={assetText('同场速查')} value={sceneId} onChange={event => onScene(event.currentTarget.value)}>
        {scenes.map(id => <option key={id} value={id}>{sceneLabel(id, catalog.scenes)}</option>)}
      </select>
      <SceneNeighbors key={sceneId} {...{ sceneId, item, catalog, onJump }} />
    </div>}
    {!!continuity.length && <details className="dd-continuity" key={asset.id}>
      <summary>{assetText('出场与状态 ·')} {continuity.length}</summary>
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
