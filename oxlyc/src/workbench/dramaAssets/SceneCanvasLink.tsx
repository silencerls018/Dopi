import { useTranslation } from 'react-i18next'
import React from 'react'
import { createProjectCanvas, switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { IconArrowUpRight, IconChevronDown, IconFocusCentered } from '@tabler/icons-react'
import type { LibraryDocument, LibrarySession } from './librarySession'

import { conflictingVideoScene, linkKnownCanvases, uniqueVideoScene } from '../../../electron/shared/drama/sceneCanvasLinks'

export function SceneCanvasLink({
  doc,
  session,
  scene,
  onScene,
  close,
  notify,
  allowCreate = false,
}: {
  doc: LibraryDocument
  session: LibrarySession
  scene: string
  onScene: (id: string) => void
  close: () => void
  notify: (text: string) => void
  allowCreate?: boolean
}) {
  const { t } = useTranslation()
  const entries = useProjectCanvasStore((s) => s.canvases)
  const active = useProjectCanvasStore((s) => s.activeCanvasId)
  const projectId = useProjectCanvasStore(s => s.projectId)
  const [saving, setSaving] = React.useState(false)
  const busy = React.useRef(false)
  const pendingCanvas = React.useRef<{ scene: string; id: string }>(undefined)
  if (projectId !== session.projectId) return null
  const links = linkKnownCanvases(doc.library.scenes, entries, doc.sceneCanvases)
  const linkedScene = Object.keys(links).find((id) => links[id] === active)
  if (!scene) return linkedScene ? <button className="drama-current-canvas" aria-label={t('runtime.sceneProduction.currentOnly')} title={t('runtime.sceneProduction.filterLinked', { scene: linkedScene })} onClick={() => onScene(linkedScene)}>
    <IconFocusCentered size={16} aria-hidden="true" /><span>{t('runtime.sceneProduction.currentScene')}</span>
  </button> : null
  const target = links[scene]
  async function assign(canvas: string, create = false) {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      if (create) {
        const store = useProjectCanvasStore.getState()
        const current = session.snapshot().document
        if (!current || store.projectId !== session.projectId || !current.library.scenes.some(s => s.id === scene))
          throw new Error(t('runtime.sceneProduction.reselectScene'))
        const linked = linkKnownCanvases(current.library.scenes, store.canvases, current.sceneCanvases)[scene]
        if (linked && linked !== pendingCanvas.current?.id) throw new Error(t('runtime.sceneProduction.existingCanvas'))
        const pending = pendingCanvas.current
        canvas = pending?.scene === scene && store.canvases.some(c => c.id === pending.id) ? pending.id : createProjectCanvas(scene).id
        pendingCanvas.current = { scene, id: canvas }
      }
      if (canvas && canvas === pendingCanvas.current?.id && (await persistActiveWorkbenchProjectNow())?.id !== session.projectId)
        throw new Error(t('runtime.sceneProduction.canvasUnsaved'))
      await session.update(current => {
        const state = useProjectCanvasStore.getState()
        if (state.projectId !== session.projectId || !current?.library.scenes.some(s => s.id === scene)) throw new Error(t('runtime.sceneProduction.reselectScene'))
        const latest = linkKnownCanvases(current.library.scenes, state.canvases, current.sceneCanvases)
        if (create && latest[scene] && latest[scene] !== canvas) throw new Error(t('runtime.sceneProduction.differentCanvas'))
        if (canvas && !state.canvases.some(c => c.id === canvas)) throw new Error(t('runtime.sceneProduction.canvasRemoved'))
        if (canvas && Object.entries(latest).some(([s, id]) => s !== scene && id === canvas))
          throw new Error(t('runtime.sceneProduction.linkedElsewhere'))
        const entry = state.canvases.find(c => c.id === canvas)
        const shotScene = uniqueVideoScene(entry?.snapshot?.nodes)
        if (entry && conflictingVideoScene(scene, shotScene))
          throw new Error(t('runtime.sceneProduction.wrongCanvas', { name: entry.name, from: shotScene, to: scene }))
        return { ...current, sceneCanvases: { ...current.sceneCanvases, [scene]: canvas } }
      })
      pendingCanvas.current = undefined
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  const picker = (
      <select
        aria-label={t('runtime.sceneProduction.linkScene')}
        value={target || ''}
        disabled={saving}
        onChange={e => void assign(e.target.value)}
      >
        <option value="">{t('runtime.sceneProduction.selectSubproject')}</option>
        {entries.map((c) => (
          <option
            key={c.id}
            value={c.id}
            disabled={Object.entries(links).some(([s, id]) => s !== scene && id === c.id)}
          >
            {c.name}
          </option>
        ))}
      </select>
  )
  const name = entries.find(c => c.id === target)?.name
  return <>
    {!target && allowCreate && <button type="button" className="primary" disabled={saving} onClick={() => void assign('', true)}>{t('runtime.sceneProduction.newCanvas')}</button>}
    {(!target || !allowCreate) && picker}
    {target && <button type="button" aria-label={t('runtime.sceneProduction.enterScene')} title={name ? t('runtime.sceneProduction.canvasTitle') + ' ' + name : t('runtime.sceneProduction.enterScene')}
      onClick={() => { if (switchProjectCanvas(target)) close() }}>
      {allowCreate ? <><IconArrowUpRight size={16} aria-hidden="true" />{t('runtime.sceneProduction.enterCanvas')}<span>{name}</span></> : t('runtime.sceneProduction.enterScene')}
    </button>}
    {target && allowCreate && <label className="scene-canvas-change" title={t('runtime.sceneProduction.changeLink')}>
      <IconChevronDown size={16} aria-hidden="true" />
      {picker}
    </label>}
  </>
}
