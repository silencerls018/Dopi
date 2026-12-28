import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { renameProjectCanvas, useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from '../../../project/projectRecordSchema'

export function useSceneFolder(projectId: string, id?: string, name?: string) {
  useEffect(() => {
    if (!projectId || !id || !name) return
    void getDesktopBridge()?.workspace.activateSceneFolder?.({ projectId, name })
      .then(folder => {
        const state = useProjectCanvasStore.getState()
        if (state.projectId !== projectId || state.activeCanvasId !== id) return
        if (folder.name !== name && state.canvases.some(item => item.id === id && item.name === name))
          renameProjectCanvas(id, folder.name)
      })
      .catch(() => {})
  }, [projectId, id, name])
}

export function useNewCanvases(canvases: ProjectGenerationCanvasEntry[], activeId: string, open: boolean) {
  const previous = useRef({ canvases, activeId })
  const [notice, setNotice] = useState<{ id: string; count: number }>()
  useEffect(() => {
    const old = previous.current
    previous.current = { canvases, activeId }
    if (open || old.activeId !== activeId) return setNotice(undefined)
    if (!old.canvases.length || old.canvases.length >= canvases.length) return
    const ids = new Set(old.canvases.map(entry => entry.id))
    const added = canvases.filter(entry => !ids.has(entry.id))
    if (added.length) setNotice({ id: added[0].id, count: added.length })
  }, [activeId, canvases, open])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), 6500)
    return () => window.clearTimeout(timer)
  }, [notice])
  return notice
}

export function useSceneDock(root: RefObject<HTMLDivElement | null>, anchor: string | undefined, availableWidth: number) {
  const [touch, setTouch] = useState(() => window.matchMedia('(pointer: coarse)').matches)
  const [width, setWidth] = useState(300)
  useEffect(() => {
    const query = window.matchMedia('(pointer: coarse)')
    const update = () => setTouch(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  // The anchor stays over the trigger. Only offset the surface when it would leave the stage.
  useLayoutEffect(() => {
    const host = root.current
    const stage = host?.closest('.generation-canvas-v2__main')
    if (!host || !stage || !anchor) return
    const position = () => {
      const bounds = stage.getBoundingClientRect()
      const dock = host.getBoundingClientRect()
      const trigger = host.querySelector(':scope > button[aria-expanded=true]')?.getBoundingClientRect() ?? dock
      const x = trigger.left + trigger.width / 2 - dock.left
      setWidth(Math.max(0, Math.floor(bounds.width) - 24))
      host.style.setProperty('--scene-anchor', x + 'px')
      host.style.setProperty('--scene-left', bounds.left + 12 - dock.left + 'px')
      host.style.setProperty('--scene-right', bounds.right - 12 - dock.left + 'px')
      host.style.setProperty('--scene-height', Math.max(70, dock.top - bounds.top - 26) + 'px')
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(host)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [root, anchor, availableWidth])
  return { touch, width }
}
