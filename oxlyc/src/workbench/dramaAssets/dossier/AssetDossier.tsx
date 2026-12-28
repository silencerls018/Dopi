import { assetText } from '../assetText'
import { IconArrowBackUp, IconSettings } from '@tabler/icons-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibraryDocument, LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import { buildDossierCatalog, dossierFocus, type DossierItem } from './dossierCatalog'
import { DossierDirectory } from './DossierDirectory'
import { DossierLinks } from './DossierLinks'
import { DossierVariants } from './DossierVariants'
import type { AssetBrowser, AssetPosition as Position } from './useAssetBrowser'
import './AssetDossier.css'

export type AssetDossierProps = {
  session: LibrarySession
  doc: LibraryDocument
  selectedId?: string
  browser?: AssetBrowser
  onSelect: (id: string) => void
  onRelations?: (roleKey: string) => void
  onAdd: (asset?: DramaAsset, kind?: 'outfit' | 'state') => void
  onManage: (asset: DramaAsset) => void
  renderBody: (asset: DramaAsset, stateIndex?: number) => ReactNode
}

function IdentityHeader({ item, onManage, back }: {
  item: DossierItem
  onManage: AssetDossierProps['onManage']
  back?: () => void
}) {
  const { entry, version } = item
  const { role } = entry
  const features = version.features
  const identity = role?.occupation || role?.type
  const alternate = version.asset.subject !== entry.name ? version.asset.subject : ''
  return <header className="dd-header">
    <div>
      {back && <button type="button" className="dd-back" title={assetText('返回上一份档案')} aria-label={assetText('返回上一份档案')}
        onClick={back}><IconArrowBackUp size={17} aria-hidden /></button>}
      <h2>{entry.name}</h2>
      {alternate && <span>{alternate}</span>}
      {identity && identity !== role?.faction && <span>{identity}</span>}
      {role?.faction && <span className="dd-faction">{role.faction}</span>}
      <button type="button" className="dd-manage" onClick={() => onManage(version.asset)}>
        <IconSettings size={16} aria-hidden />{assetText('管理资产')}
      </button>
    </div>
    {role?.intro && role.intro !== features && <p>{role.intro}</p>}
    {features && <p className="dd-features">
      <span>{entry.category === 'character' ? assetText('识别特征') : assetText('视觉特征')}</span>{features}
    </p>}
  </header>
}

function DossierSession({ doc, browser, selectedId, onSelect, onAdd, onManage, onRelations, renderBody }: AssetDossierProps) {
  const { library, skillSource, sceneCanvases } = doc
  const catalog = useMemo(() => browser?.catalog ?? buildDossierCatalog({ library, skillSource, sceneCanvases }),
    [browser?.catalog, library, skillSource, sceneCanvases])
  const current = catalog.byAsset.get(selectedId ?? '') ?? catalog.byAsset.values().next().value
  const surface = useRef<HTMLDivElement>(null)
  const [local, setLocal] = useState<Position>()
  const position = browser ? browser.position : local
  const setPosition = browser?.rememberPosition ?? setLocal
  const [previous, setPrevious] = useState<Position>()
  const currentId = current?.version.asset.id
  useLayoutEffect(() => {
    if (surface.current) surface.current.scrollTop = 0
  }, [currentId])
  if (!current) return <div className="dd-empty">
    <p>{assetText('还没有可展示的资产')}</p>
    <button type="button" onClick={() => onAdd()}>{assetText('手动添加资产')}</button>
  </div>

  const { asset, scenes } = current.version
  const selected = position?.id === asset.id ? position : undefined
  // Prompt labels are unique on a card and survive agent rewrites that reorder states.
  const stateIndex = Math.max(0, asset.statePrompts?.findIndex(s => s.label === selected?.promptLabel) ?? 0)
  const promptLabel = asset.statePrompts?.[stateIndex]?.label
  const stateScene = asset.states.find(s => s.label === promptLabel)?.scenes[0]
  const sceneId = selected?.scene && scenes.includes(selected.scene) ? selected.scene : stateScene || scenes[0] || ''
  const here = { id: asset.id, promptLabel, scene: sceneId }
  function go(next: Position, remember?: Position) {
    setPosition(next)
    setPrevious(remember)
    if (asset.id !== next.id) onSelect(next.id)
  }
  function jump(id: string, scene?: string) {
    const target = catalog.byAsset.get(id)
    if (target) go({ id, ...dossierFocus(target.version, '', scene) }, here)
  }
  const back = selected && previous && catalog.byAsset.has(previous.id) ? () => go(previous) : undefined
  return <div ref={surface} className="drama-dossier" role="region" aria-label={assetText('资产档案')} tabIndex={0}>
    <DossierDirectory browser={browser} doc={doc} catalog={catalog} current={current} onAdd={onAdd} onSelect={(id, focus) => {
      if (asset.id !== id || focus?.promptLabel || focus?.scene) go(focus?.promptLabel || focus?.scene ? { id, ...focus } : browser?.positions.get(id) ?? { id })
    }} />
    <div className="drama-dossier-detail">
      <IdentityHeader item={current} onManage={onManage} back={back} />
      <DossierVariants item={current} doc={doc} stateIndex={stateIndex} onAdd={onAdd}
        onChoose={(next, index) => go({ id: next.id, promptLabel: next.statePrompts?.[index]?.label,
          scene: next.states.find(state => state.label === next.statePrompts?.[index]?.label)?.scenes[0] })} />
      <div className="drama-dossier-content">{renderBody(asset, stateIndex)}</div>
      <DossierLinks item={current} library={library} catalog={catalog} sceneId={sceneId}
        onScene={scene => setPosition({ ...here, scene })} onJump={jump} onRelations={onRelations} />
    </div>
  </div>
}

export function AssetDossier(props: AssetDossierProps) {
  return <DossierSession key={props.session.projectId} {...props} />
}
