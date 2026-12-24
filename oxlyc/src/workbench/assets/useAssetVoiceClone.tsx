import React from 'react'
import type { AssetRef } from './assetTypes'
import { AssetVoiceCloneDialog } from './AudioAssetActions'

export function useAssetVoiceClone(projectId: string | null) {
  const [target, setTarget] = React.useState<{ projectId: string; asset: AssetRef } | null>(null)
  React.useEffect(() => setTarget(null), [projectId])
  const asset = target?.projectId === projectId ? target.asset : undefined
  return {
    active: !!asset,
    open: (item: AssetRef) => {
      if (!projectId || item.kind !== 'audio' || item.origin.source === 'project' && item.origin.projectId !== projectId) return
      setTarget({ projectId, asset: item })
    },
    dialog: asset && projectId && <AssetVoiceCloneDialog key={asset.id} asset={asset} projectId={projectId} onClose={() => setTarget(null)} />,
  }
}
