import React from 'react'
import { type AssetKind, type AssetRef, filterAssets } from './assetTypes'
import { ReferencePicker } from './ReferencePicker'
import { ReferencePickerSource, useReferencePickerSource } from './referencePickerSource'
import { assetAsChoice, choiceAsAsset } from './referencePickerModel'
import { useAssetPool } from './useAssetPool'
import { useDramaVideoReferences, withDramaVideoReferences } from './useDramaVideoReferences'

type AssetPickerProps = {
  projectId: string | null
  videoReferences?: boolean
  accept?: AssetKind[]
  onPick: (asset: AssetRef) => void
  onUpload: (file: File, kind: AssetKind) => void
  onBrowseAll?: () => void
  atLimitKinds?: AssetKind[]
  uploading?: boolean
  className?: string
}

export default function AssetPicker(props: AssetPickerProps) {
  const scope = React.useContext(ReferencePickerSource)
  return scope ? <NodePicker {...props} /> : <StandalonePicker {...props} />
}

const emptySearch = () => []
function NodePicker(props: AssetPickerProps) {
  const source = useReferencePickerSource(emptySearch)
  return <ReferencePicker {...props} search={source.search} loading={source.loading}
    onChoose={item => props.onPick(choiceAsAsset(item, props.projectId))} onBrowse={props.onBrowseAll} />
}

// The slot component also works outside a node editor, where there is no graph target.
function StandalonePicker(props: AssetPickerProps) {
  const pool = useAssetPool(props.projectId)
  const directory = useDramaVideoReferences(props.videoReferences ? props.projectId : null)
  const assets = React.useMemo(() => withDramaVideoReferences(pool.assets, directory.assets), [pool.assets, directory.assets])
  const search = React.useCallback((query: string) => filterAssets(assets, { query }).map(assetAsChoice), [assets])
  return <ReferencePicker {...props} search={search} loading={pool.loading || directory.loading}
    onChoose={item => {
      const selected = assets.find(asset => assetAsChoice(asset).key === item.key)
      if (selected) props.onPick(selected)
    }} onBrowse={props.onBrowseAll} />
}
