import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ScreenshotPreview, ScreenshotRegion } from '../../../../electron/shared/canvasScreenshot'
import { toast } from '../../../ui/toast'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useCanvasOpeningStore } from '../loading/canvasOpeningStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { ScreenshotCropOverlay } from './ScreenshotCropOverlay'

export function useCanvasScreenshotCapture({ readOnly, stageRef, getInsertPosition, categoryId }: {
  readOnly: boolean
  stageRef: React.RefObject<HTMLDivElement | null>
  getInsertPosition: () => { x: number; y: number }
  categoryId?: string
}): { screenshotOverlay: React.JSX.Element | null } {
  const { t } = useTranslation()
  const [capture, setCapture] = React.useState<ScreenshotPreview | null>(null)
  const active = React.useRef<string | null>(null)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const reading = useCanvasOpeningStore(state => state.reading)
  const api = getDesktopBridge()?.screenshot

  React.useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || !api?.setTarget || readOnly || reading || !projectId || !canvasId) return
    const slot = stage.closest('.workbench-shell__workspace')
    const fail = () => toast(t('generationCommon.screenshot.failed'), 'error')
    const release = () => {
      if (!active.current) return
      active.current = null
      setCapture(null)
      void api.setTarget(null).catch(error => console.warn('[screenshot] detach failed', error))
    }
    const attach = () => {
      if (slot?.matches('[hidden], [inert], [aria-hidden="true"]')) { release(); return }
      if (active.current) return
      const token = crypto.randomUUID()
      active.current = token
      void api.setTarget({ projectId, canvasId, token }).catch(() => {
        if (active.current === token) { active.current = null; fail() }
      })
    }
    const cancelCapture = api.onCaptured(next => {
      if (next.token !== active.current || !stage.isConnected || !stage.closest('.workbench-generation__canvas')
          || stage.closest('[inert]') || stage.parentElement?.querySelector('[data-canvas-orb-board]')) {
        void api.discard(next.id).catch(fail)
        return
      }
      setCapture(next)
    })
    const cancelDenied = api.onDenied(() => toast(t('generationCommon.screenshot.denied'), 'error'))
    const cancelFailed = api.onFailed(({ reason }) => {
      if (reason === 'no-project') toast(t('generationCommon.screenshot.noProject'), 'error')
      else fail()
    })
    // The workbench keeps inactive tabs mounted. Their captures must not outlive the visible board.
    const observer = new MutationObserver(attach)
    if (slot) observer.observe(slot, { attributes: true, attributeFilter: ['hidden', 'inert', 'aria-hidden'] })
    attach()
    return () => {
      observer.disconnect()
      cancelCapture()
      cancelDenied()
      cancelFailed()
      release()
    }
  }, [api, projectId, canvasId, categoryId, readOnly, reading, stageRef, t])

  if (!api || !capture || readOnly || reading) return { screenshotOverlay: null }
  const current = () => {
    const board = useProjectCanvasStore.getState()
    return capture.token === active.current && board.projectId === projectId && board.activeCanvasId === canvasId &&
      !useCanvasOpeningStore.getState().reading && stageRef.current?.isConnected && !stageRef.current.closest('[inert]')
  }
  const cancel = () => {
    setCapture(null)
    void api.discard(capture.id).catch(error => console.warn('[screenshot] discard failed', error))
  }
  const confirm = async (region: ScreenshotRegion | null) => {
    if (!current()) { cancel(); return }
    const { url } = await api.commit({ id: capture.id, region })
    if (!current()) return
    if (!url || !url.startsWith('oxlyc-local://')) throw new Error('No local screenshot asset')
    const store = useGenerationCanvasStore.getState()
    const created = store.addNode({
      kind: 'image', title: t('generationCommon.screenshot.nodeTitle'), position: getInsertPosition(),
      ...(categoryId ? { categoryId } : {}),
    })
    store.updateNode(created.id, {
      status: 'success', result: { id: `screenshot-${capture.id}`, type: 'image', url, createdAt: Date.now() },
    })
    store.selectNode(created.id)
    setCapture(null)
  }
  return { screenshotOverlay: <ScreenshotCropOverlay key={capture.id} capture={capture} onConfirm={confirm} onClose={cancel} /> }
}
