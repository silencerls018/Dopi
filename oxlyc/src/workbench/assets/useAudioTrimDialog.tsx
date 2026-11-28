import React from 'react'
import { AudioTrimDialog } from './AudioTrimDialog'
import type { AssetRef } from './assetTypes'

/** Capture project ownership when opening; changing projects unmounts/cancels the old dialog. */
export function useAudioTrimDialog(projectId: string | null, onSaved: () => void) {
  const [target, setTarget] = React.useState<{ projectId: string; asset: AssetRef } | null>(null)
  React.useEffect(() => setTarget(null), [projectId])
  return {
    active: Boolean(target && target.projectId === projectId),
    open: (asset: AssetRef) => { if (projectId && asset.kind === 'audio') setTarget({ projectId, asset }) },
    dialog: target && target.projectId === projectId ? <AudioTrimDialog key={`${target.projectId}:${target.asset.renderUrl}`}
      {...target} onClose={() => setTarget(null)} onSaved={onSaved} /> : null,
  }
}
