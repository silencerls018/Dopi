import { IconArrowUpRight, IconFileText } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { CanvasScriptReceipt } from '../../../../electron/shared/canvasScriptReference'
import { toast } from '../../../ui/toast'
import { isCreationProjectReady } from '../../creation/creationBackgroundTurn'
import { openScriptScene } from '../../creation/openScriptScene'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { resolveScriptReceipt } from '../agent/canvasScriptScene'

export function CanvasScriptNotice({ projectId, receipt, label }: { projectId: string; receipt: CanvasScriptReceipt; label: string }) {
  const { t } = useTranslation()
  const title = t('generationCommon.scriptScene.label', { scene: label })
  const open = () => {
    if (!isCreationProjectReady(projectId) || useProjectCanvasStore.getState().projectId !== projectId) {
      toast(t('generationCommon.scriptScene.unavailable'), 'warning')
      return
    }
    const scene = resolveScriptReceipt(receipt, projectId, useWorkbenchStore.getState().workbenchDocument)
    if (!scene) toast(t('generationCommon.scriptScene.changed'), 'warning')
    else openScriptScene(projectId, scene)
  }
  return <button type="button" className="canvas-chat__reference canvas-chat__script" onClick={open}
    title={title + ' · ' + t('generationCommon.scriptScene.open')}>
    <IconFileText size={15} /><span>{title}</span><IconArrowUpRight size={13} />
  </button>
}
