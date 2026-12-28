import { assetText } from '../assetText'
import { IconHanger, IconPlus, IconStack2 } from '@tabler/icons-react'
import type { ReactNode } from 'react'
import type { LibraryDocument } from '../librarySession'
import type { DramaAsset } from '../model'
import { characterRows, type DossierItem, type DossierVersion } from './dossierCatalog'
import { DossierThumb } from './DossierThumb'

type VariantProps = {
  doc: LibraryDocument
  item: DossierItem
  stateIndex: number
  onChoose: (asset: DramaAsset, stateIndex: number) => void
  onAdd: (asset?: DramaAsset, kind?: 'outfit' | 'state') => void
}

function ChoiceGroup({ label, children, add, addName }: {
  label: string
  children: ReactNode
  add?: () => void
  addName?: string
}) {
  return <div role="group" aria-label={label} className="dd-choices">
    <span className="dd-choice-name">
      {label !== assetText('年龄阶段') && (label === assetText('服装') || label === assetText('造型')
        ? <IconHanger size={16} aria-hidden /> : <IconStack2 size={16} aria-hidden />)}
      {label}
    </span>
    {children}
    {add && <button type="button" className="dd-add" title={addName} aria-label={addName} onClick={add}>
      <IconPlus size={16} aria-hidden />
    </button>}
  </div>
}

/** A manual state has its own media and asset ID. A writer's state on a card
 * shares its media and must select the matching prompt without changing ID. */
export function DossierVariants({ doc, item, stateIndex, onChoose, onAdd }: VariantProps) {
  const { entry, version } = item
  const { asset } = version
  function choice(target: DossierVersion, label: string, pressed: boolean, index = 0, withImage = true) {
    return <button type="button" className="dd-choice" key={JSON.stringify([target.asset.id, index])}
      aria-pressed={pressed} title={label} onClick={() => { if (!pressed) onChoose(target.asset, index) }}>
      {withImage && <DossierThumb doc={doc} asset={target.asset} />}<span>{label}</span>
    </button>
  }
  function promptStates(target: DossierVersion) {
    return target.asset.statePrompts?.map(({ label }, index) =>
      choice(target, label, version === target && stateIndex === index, index, false))
  }

  if (entry.category !== 'character') {
    const isScene = entry.category === 'scene'
    return <div className="dd-variants">
      <ChoiceGroup label={isScene || asset.statePrompts?.length ? assetText('版本') : assetText('状态')}
        add={() => onAdd(asset, 'state')} addName={isScene ? assetText('添加场景版本') : assetText('添加道具状态')}>
        {entry.versions.map(candidate => choice(candidate, candidate.label, version === candidate))}
      </ChoiceGroup>
      {!!asset.statePrompts?.length && <ChoiceGroup label={assetText('状态')}>{promptStates(version)}</ChoiceGroup>}
    </div>
  }

  const { stages, base, outfits, outfit, states, hasWardrobe } = characterRows(item)
  const showAge = stages.size > 1 || !!version.stage
  const extraState = !!states.length || !!outfit.asset.statePrompts?.length
  return <div className="dd-variants">
    {showAge && <div className="dd-ages">
      <ChoiceGroup label={assetText('年龄阶段')}>
        {[...stages].map(([stage, candidate]) =>
          choice(stage === version.stage ? version : candidate, stage || assetText('未分阶段'), stage === version.stage))}
      </ChoiceGroup>
    </div>}
    <ChoiceGroup label={hasWardrobe ? assetText('服装') : assetText('造型')} addName={assetText('添加服装')} add={() => onAdd(base.asset, 'outfit')}>
      {outfits.map(candidate => choice(candidate, candidate.label, candidate === outfit))}
    </ChoiceGroup>
    <ChoiceGroup label={assetText('状态')} addName={assetText('添加状态')} add={() => onAdd(outfit.asset, 'state')}>
      {extraState && [outfit, ...states].map(target =>
        target.asset.statePrompts?.length ? promptStates(target)
          : choice(target, target === outfit ? assetText('原造型') : target.label, target === version))}
    </ChoiceGroup>
  </div>
}
