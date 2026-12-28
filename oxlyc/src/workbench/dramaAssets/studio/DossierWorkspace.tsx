import { assetText } from '../assetText'
import { useState } from 'react'
import { composeStudioText } from '../../../../electron/shared/drama/studioPrompt'
import { AssetDossier, type AssetDossierProps } from '../dossier/AssetDossier'
import { imagePromptBody } from '../imagePromptBody'
import type { DramaAsset } from '../model'
import type { DramaImageRef } from '../persistence'
import { VisualProfileDialog } from '../vision/VisualProfileDialog'
import { AssetStudioBody } from './AssetStudioBody'
import { studioSlot } from './studioDraft'
import { studioRecipe, updateStudioAsset, type StudioGenerationSeed } from './recipe'

type Props = Omit<AssetDossierProps, 'renderBody'> & {
  onAdvanced: (seed: StudioGenerationSeed) => void
  onTurnaround: (assetId: string, source: DramaImageRef) => void
}

export function DossierWorkspace(props: Props) {
  const { doc, session, onTurnaround, onAdvanced } = props
  const [local, setLocal] = useState<{ asset: DramaAsset; stateIndex?: number }>()
  return <>
    <AssetDossier {...props} renderBody={(asset, stateIndex) => <AssetStudioBody
      key={JSON.stringify([session.projectId, studioSlot(asset, stateIndex)])} asset={asset} stateIndex={stateIndex} doc={doc} session={session}
      onVisual={() => setLocal({ asset, stateIndex })} onTurnaround={onTurnaround} onAdvanced={onAdvanced} />} />
    {local && <StudioVisualSettings {...local} session={session} doc={doc} close={() => setLocal(undefined)} />}
  </>
}

export function StudioVisualSettings({ session, doc, asset, stateIndex, close }: Pick<Props, 'doc' | 'session'> & {
  asset?: DramaAsset; stateIndex?: number; close: () => void
}) {
  const [start] = useState(asset ? asset.visualProfile : doc.library.visualProfile)
  const check = (profile: typeof start) => {
    if (JSON.stringify(start) !== JSON.stringify(profile)) throw new Error(assetText('视觉设定已更新，请重新打开核对。'))
  }
  return <VisualProfileDialog library={doc.library} script={doc.skillSource?.script || doc.importedScript || ''} asset={asset}
    onClose={close} onSave={visualProfile => asset ? updateStudioAsset(session, asset, live => {
      check(live.visualProfile)
      return { ...live, visualProfile }
    }) : session.update(current => {
      if (!current) throw new Error(assetText('请重新打开资产库。'))
      check(current.library.visualProfile)
      return { ...current, library: { ...current.library, visualProfile } }
    })}
    renderPrompt={(target, profile) => {
      const { item } = studioRecipe(doc, target, stateIndex)
      return imagePromptBody({ prompt: composeStudioText(target, item, profile), negativePrompt: item.negative })
    }} />
}
