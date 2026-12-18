import { IconLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { audioDisplayName, type AssetRef } from './assetTypes'
import { saveAudioClassifications } from './audioClassifications'
import { announceSavedAudio } from './audioSaveFeedback'

const pending = new Set<string>()
export function JoinAudioMenuItem({ clips, projectId, onClose, onSaved }: {
  clips: AssetRef[]; projectId: string | null; onClose: () => void; onSaved?: () => void
}) {
  const { t } = useTranslation()
  if (!projectId || clips.length < 2) return null
  const join = async (origin: DOMRect) => {
    onClose()
    const key = JSON.stringify([projectId, ...clips.map(clip => clip.renderUrl)])
    if (pending.has(key)) return
    pending.add(key)
    try {
      const api = getDesktopBridge()?.audio?.join
      if (!api) throw new Error(t('assetLibrary.joinUnavailable'))
      const project = useProjectCanvasStore.getState()
      const sceneName = project.canvases.find(canvas => canvas.id === project.activeCanvasId)?.name
      toast(t('assetLibrary.joiningAudio', { count: clips.length }), 'info')
      const output = await api({ projectId, sourceUrls: clips.map(clip => clip.renderUrl), sceneName,
        name: t('assetLibrary.joinName', { name: audioDisplayName(clips[0].name) }) })
      let tag = clips.every(clip => clip.audioTag === clips[0].audioTag) ? clips[0].audioTag : undefined
      if (tag) {
        try { await saveAudioClassifications(projectId, [{ ...clips[0], renderUrl: output.url }], tag) }
        catch (error) { tag = undefined; toast(String(error), 'error') }
      }
      if (useProjectCanvasStore.getState().projectId === projectId) {
        onSaved?.()
        if (!announceSavedAudio({ projectId, action: 'join', origin, url: output.url, name: output.name, tag })) {
          toast(t('assetLibrary.joinedAudio', { name: output.name }), 'success')
        }
      }
    } catch (error) { toast(t('assetLibrary.joinFailed', { reason: error instanceof Error ? error.message : String(error) }), 'error') }
    finally { pending.delete(key) }
  }
  return <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm hover:bg-oxlyc-ink-05"
    title={clips.map(clip => clip.name).join(' → ')} onClick={event => void join(event.currentTarget.getBoundingClientRect())}>
    <IconLink size={16} />{t('assetLibrary.joinAudio', { count: clips.length })}
  </button>
}
