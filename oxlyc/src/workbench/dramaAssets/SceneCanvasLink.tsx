import React from 'react'
import { createProjectCanvas, switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { IconFocusCentered } from '@tabler/icons-react'
import type { LibraryDocument, LibrarySession } from './librarySession'

type Entry = { id: string; name: string }
const sceneNumber = (name: string) =>
  /^\d+(?:-\d+)*$/.test(name)
    ? name
        .split('-')
        .map((n) => n.replace(/^0+(?=\d)/, ''))
        .join('-')
    : name

export function linkKnownCanvases(
  scenes: readonly { id: string }[],
  entries: readonly Entry[],
  prior: Record<string, string> = {},
) {
  const valid = new Set(entries.map((e) => e.id))
  const links: Record<string, string> = Object.create(null)
  for (const { id } of scenes) {
    if (Object.prototype.hasOwnProperty.call(prior, id) && (!prior[id] || valid.has(prior[id]))) links[id] = prior[id]
  }
  const assigned = new Set(Object.values(links))
  for (const scene of scenes) {
    if (Object.prototype.hasOwnProperty.call(links, scene.id)) continue
    const key = sceneNumber(scene.id)
    const exact = entries.filter((c) => c.name === scene.id)
    const candidates = exact.length
      ? exact
      : scenes.filter((s) => sceneNumber(s.id) === key).length === 1
        ? entries.filter((c) => sceneNumber(c.name) === key)
        : []
    if (candidates.length === 1 && !assigned.has(candidates[0].id)) {
      links[scene.id] = candidates[0].id
      assigned.add(candidates[0].id)
    }
  }
  return links
}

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
  if (!scene) return linkedScene ? <button className="drama-current-canvas" title="查看当前画布用到的素材" onClick={() => onScene(linkedScene)}>
    <IconFocusCentered size={16} aria-hidden="true" /><span>查看当前画布用到的素材</span>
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
        return { ...current, sceneCanvases: { ...latest, [scene]: canvas } }
      })
      pendingCanvas.current = undefined
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  return (
    <>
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
      {!target && allowCreate && <button disabled={saving} onClick={() => void assign('', true)}>新建本场画布</button>}
      {target && (
        <button
          onClick={() => {
            if (switchProjectCanvas(target)) close()
          }}
        >
          进入场次画布
        </button>
      )}
    </>
  )
}
