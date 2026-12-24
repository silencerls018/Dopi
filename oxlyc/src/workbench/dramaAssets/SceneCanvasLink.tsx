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
  const entries = useProjectCanvasStore((s) => s.canvases)
  const active = useProjectCanvasStore((s) => s.activeCanvasId)
  const projectId = useProjectCanvasStore(s => s.projectId)
  const [saving, setSaving] = React.useState(false)
  const busy = React.useRef(false)
  const pendingCanvas = React.useRef<{ scene: string; id: string }>()
  if (projectId !== session.projectId) return null
  const links = linkKnownCanvases(doc.library.scenes, entries, doc.sceneCanvases)
  const linkedScene = Object.keys(links).find((id) => links[id] === active)
  if (!scene) return linkedScene ? <button className="drama-current-canvas" aria-label="只看当前场次" title={'只看当前画布关联的第 ' + linkedScene + ' 场素材'} onClick={() => onScene(linkedScene)}>
    <IconFocusCentered size={16} aria-hidden="true" /><span>当前场次</span>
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
          throw new Error('场次已变化，请重新选择。')
        const linked = linkKnownCanvases(current.library.scenes, store.canvases, current.sceneCanvases)[scene]
        if (linked && linked !== pendingCanvas.current?.id) throw new Error('本场已有画布，请直接进入。')
        const pending = pendingCanvas.current
        canvas = pending?.scene === scene && store.canvases.some(c => c.id === pending.id) ? pending.id : createProjectCanvas(scene).id
        pendingCanvas.current = { scene, id: canvas }
      }
      if (canvas && canvas === pendingCanvas.current?.id && (await persistActiveWorkbenchProjectNow())?.id !== session.projectId)
        throw new Error('本场画布还未保存，请待项目就绪后重试。')
      await session.update(current => {
        const state = useProjectCanvasStore.getState()
        if (state.projectId !== session.projectId || !current?.library.scenes.some(s => s.id === scene)) throw new Error('场次已变化，请重新选择。')
        const latest = linkKnownCanvases(current.library.scenes, state.canvases, current.sceneCanvases)
        if (create && latest[scene] && latest[scene] !== canvas) throw new Error('本场已关联其他画布，请重新核对。')
        if (canvas && !state.canvases.some(c => c.id === canvas)) throw new Error('画布已移除，请重新选择。')
        if (canvas && Object.entries(latest).some(([s, id]) => s !== scene && id === canvas))
          throw new Error('该子项目已关联其他场次。')
        const entry = state.canvases.find(c => c.id === canvas)
        const shotScene = uniqueVideoScene(entry?.snapshot?.nodes)
        if (entry && conflictingVideoScene(scene, shotScene))
          throw new Error('画布 ' + entry.name + ' 的镜头属于第 ' + shotScene + ' 场，请为第 ' + scene + ' 场选择对应画布。')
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
        aria-label="关联场次子项目"
        value={target || ''}
        disabled={saving}
        onChange={e => void assign(e.target.value)}
      >
        <option value="">选择关联的场次子项目</option>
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
    {!target && allowCreate && <button type="button" className="primary" disabled={saving} onClick={() => void assign('', true)}>新建本场画布</button>}
    {(!target || !allowCreate) && picker}
    {target && <button type="button" aria-label="进入场次画布" title={name ? '进入画布 · ' + name : '进入场次画布'}
      onClick={() => { if (switchProjectCanvas(target)) close() }}>
      {allowCreate ? <><IconArrowUpRight size={16} aria-hidden="true" />进入画布<span>{name}</span></> : '进入场次画布'}
    </button>}
    {target && allowCreate && <label className="scene-canvas-change" title="更换关联的画布">
      <IconChevronDown size={16} aria-hidden="true" />
      {picker}
    </label>}
  </>
}
