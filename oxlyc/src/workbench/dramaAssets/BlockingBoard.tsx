import { useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'
import { blockingActorColor, type BlockingFrame } from '../../../electron/shared/sceneBlocking'
import { boardHeight, boardPosition, boardWidth, drawBlockingDiagram, floorPoint } from './blockingDiagram'

export type CastMember = { id: string; name: string }
type Item = { kind: 'actor'; id: string } | { kind: 'anchor'; index: number }

export function BlockingBoard({ frame, cast, colors, edit }: { frame: BlockingFrame; cast: CastMember[]; colors: Record<string, string>; edit: (change: Partial<BlockingFrame>) => void }) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const dragging = useRef<{ item: Item; pointerId: number; dx: number; dy: number } | null>(null)
  const [item, setItem] = useState<Item | null>(null)
  const [name, setName] = useState('')
  const [landmark, setLandmark] = useState('')
  const actor = item?.kind === 'actor' ? frame.actors.find(a => a.id === item.id) : undefined
  const anchor = item?.kind === 'anchor' ? frame.anchors[item.index] : undefined
  const selected = actor?.id ?? (anchor && item?.kind === 'anchor' ? 'anchor:' + item.index : '')
  useEffect(() => { if (canvas.current) drawBlockingDiagram(canvas.current, frame, colors, selected) }, [frame, colors, selected])
  function updateItem(target: Item, patch: { x?: number; y?: number; facing?: number }) {
    if (target.kind === 'actor') edit({ actors: frame.actors.map(a => a.id === target.id ? { ...a, ...patch } : a) })
    else edit({ anchors: frame.anchors.map((a, i) => i === target.index ? { ...a, ...patch } : a) })
  }
  function coords(event: React.PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - bounds.left) / bounds.width * boardWidth, y: (event.clientY - bounds.top) / bounds.height * boardHeight }
  }
  function addActor(member: CastMember) {
    if (!frame.actors.some(a => a.id === member.id)) {
      const i = frame.actors.length
      edit({ actors: [...frame.actors, { ...member, x: 20 + (i % 5) * 15, y: 33 + (Math.floor(i / 5) % 4) * 14, facing: 0 }] })
    }
    setItem({ kind: 'actor', id: member.id })
  }
  const available = cast.filter(person => !frame.actors.some(a => a.id === person.id))
  return <section className="blocking-board" aria-label={t('runtime.sceneBlocking.manual')}>
    <canvas ref={canvas} width={boardWidth} height={boardHeight} aria-label={t('runtime.sceneBlocking.canvasHint')}
      onPointerDown={event => {
        if (event.button !== 0 || dragging.current) return
        const cursor = coords(event)
        const markers = [
          ...frame.actors.map(a => ({ ...floorPoint(a.x, a.y), item: { kind: 'actor', id: a.id } as Item })),
          ...frame.anchors.map((a, index) => ({ ...floorPoint(a.x, a.y), item: { kind: 'anchor', index } as Item })),
        ].map(m => ({ ...m, distance: Math.hypot(cursor.x - m.x, cursor.y - m.y + (m.item.kind === 'actor' ? 8 : 0)) })).sort((a, b) => a.distance - b.distance)
        const marker = markers[0]
        const radius = event.pointerType === 'touch' ? Math.max(35, 18 * boardWidth / event.currentTarget.getBoundingClientRect().width) : 35
        if (marker && marker.distance <= radius) {
          event.currentTarget.setPointerCapture(event.pointerId)
          dragging.current = { item: marker.item, pointerId: event.pointerId, dx: marker.x - cursor.x, dy: marker.y - cursor.y }
          setItem(marker.item)
        }
      }}
      onPointerMove={event => {
        const drag = dragging.current
        if (drag?.pointerId !== event.pointerId) return
        const p = coords(event)
        updateItem(drag.item, boardPosition(p.x + drag.dx, p.y + drag.dy))
      }}
      onLostPointerCapture={event => { if (event.pointerId === dragging.current?.pointerId) dragging.current = null }}
      onPointerUp={event => { if (event.pointerId === dragging.current?.pointerId) dragging.current = null }} />
    <div className="blocking-roster" aria-label={t('runtime.sceneBlocking.subjects')}>
      {frame.actors.map(a => <button type="button" key={a.id} aria-pressed={selected === a.id} onClick={() => setItem({ kind: 'actor', id: a.id })}>
        <i style={{ background: colors[a.id] || blockingActorColor(a.id) }} />{a.name}</button>)}
      {frame.anchors.map((a, index) => <button type="button" key={index} aria-pressed={selected === 'anchor:' + index} onClick={() => setItem({ kind: 'anchor', index })}>{a.label}</button>)}
    </div>
    {item && (actor || anchor) && <div className="blocking-coords">
      <strong>{actor?.name || anchor?.label}</strong>
      {(['x', 'y'] as const).map((axis, i) => <label key={axis}>{[t('runtime.sceneBlocking.horizontal'), t('runtime.sceneBlocking.depth')][i]}
        <input type="number" min={0} max={100} value={(actor || anchor)![axis]} onChange={e => updateItem(item, { [axis]: Math.max(0, Math.min(100, Number(e.target.value))) })} /></label>)}
      {actor && <label>{t('runtime.sceneBlocking.facing')}<input type="number" min={0} max={360} step={15} value={actor.facing} onChange={e => updateItem(item, { facing: Math.max(0, Math.min(360, Number(e.target.value))) })} /></label>}
      <button type="button" onClick={() => { if (item.kind === 'actor') edit({ actors: frame.actors.filter(a => a.id !== item.id) }); else edit({ anchors: frame.anchors.filter((_, index) => index !== item.index) }); setItem(null) }}>{t('runtime.sceneBlocking.remove')}</button>
    </div>}
    {available.length > 0 && <label>{t('runtime.sceneBlocking.cast')}<select value="" onChange={e => { const person = available.find(a => a.id === e.target.value); if (person) addActor(person) }}>
      <option value="">{t('runtime.sceneBlocking.addFromProject')}</option>{available.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
    <div className="blocking-inline-input"><input aria-label={t('runtime.sceneBlocking.enterCharacter')} placeholder={t('runtime.sceneBlocking.characterName')} maxLength={80} value={name} onChange={e => setName(e.target.value)} />
      <button type="button" disabled={!name.trim()} onClick={() => {
        const text = name.trim()
        const known = cast.find(a => a.name === text) ?? frame.actors.find(a => a.name === text)
        addActor(known ?? { id: 'name:' + text.normalize('NFKC').toLowerCase(), name: text }); setName('')
      }}>{t('runtime.sceneBlocking.addCharacter')}</button></div>
    <div className="blocking-inline-input"><input aria-label={t('runtime.sceneBlocking.enterLandmark')} placeholder={t('runtime.sceneBlocking.landmarkExample')} maxLength={80} value={landmark} onChange={e => setLandmark(e.target.value)} />
      <button type="button" disabled={!landmark.trim()} onClick={() => {
        const index = frame.anchors.length
        edit({ anchors: [...frame.anchors, { label: landmark.trim(), x: 18 + (index % 4) * 20, y: 15 }] })
        setItem({ kind: 'anchor', index }); setLandmark('')
      }}>{t('runtime.sceneBlocking.addLandmark')}</button></div>
  </section>
}
