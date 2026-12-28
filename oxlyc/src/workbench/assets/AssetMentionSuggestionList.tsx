import React from 'react'
import type { Editor } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { videoAssetReferenceRange } from '../../../electron/shared/assetReferenceName'
import { showInfoToast } from '../../utils/showInfoToast'
import { hostedAssetUrl, importWorkbenchLocalAssetFile } from '../api/assetUploadApi'
import { AssetBrowserDialog } from './AssetBrowserDialog'
import { useReferencePickerSource } from './referencePickerSource'
import { ReferencePicker, type PickerKeyHandler } from './ReferencePicker'
import type { ReferenceChoice } from './referencePickerModel'
import type { AssetKind } from './assetTypes'

export type MentionSuggestionItem = ReferenceChoice
export type MentionSuggestionListRef = PickerKeyHandler
type Props = {
  editor: Editor
  query: string
  search: (query: string, insideAssetSection: boolean) => ReferenceChoice[]
  command: (item: ReferenceChoice) => void
}

const AssetMentionSuggestionList = React.forwardRef<PickerKeyHandler, Props>(({ editor, query, search, command }, ref) => {
  const { t } = useTranslation()
  const prefix = editor.state.doc.textBetween(0, editor.state.selection.from, '\n', '\uFFFC')
  const inside = videoAssetReferenceRange(prefix)?.end === prefix.length
  const fallback = React.useCallback((q: string) => search(q, inside), [inside, search])
  const source = useReferencePickerSource(fallback, inside)
  const [browsing, setBrowsing] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const active = React.useRef<symbol>(undefined)
  const latest = React.useRef(command)
  latest.current = command
  React.useEffect(() => {
    active.current = Symbol()
    setUploading(false)
    return () => { active.current = undefined }
  }, [editor, source.projectId])
  const upload = async (file: File, kind: AssetKind) => {
    const session = active.current
    if (!session || !source.projectId || uploading) return
    setUploading(true)
    try {
      const url = hostedAssetUrl(await importWorkbenchLocalAssetFile(file, file.name, { projectId: source.projectId }))
      if (active.current !== session || editor.isDestroyed) return
      if (!url) throw new Error(t('generationCommon.node.assetDrop.missingUrl'))
      latest.current({ key: 'library:' + url, label: file.name, group: 'library', assetKind: kind, url })
    } catch (error) {
      if (active.current === session) showInfoToast(error instanceof Error ? error.message : String(error))
    } finally {
      if (active.current === session) setUploading(false)
    }
  }
  return <>
    <ReferencePicker ref={ref} mention query={query} loading={source.loading} search={source.search} onChoose={command}
      uploading={uploading} onUpload={source.projectId ? upload : undefined}
      onBrowse={source.projectId ? () => setBrowsing(true) : undefined} />
    {browsing && <AssetBrowserDialog projectId={source.projectId} singleSelection videoReferences
      onClose={() => setBrowsing(false)} onConfirm={([asset]) => {
        if (!asset) return
        const item = source.search('').find(candidate => candidate.url === asset.renderUrl && candidate.assetKind === asset.kind)
        if (item) command(item)
        else showInfoToast(t('connection.sourceUnavailable'))
      }} />}
  </>
})
AssetMentionSuggestionList.displayName = 'AssetMentionSuggestionList'
export default AssetMentionSuggestionList
