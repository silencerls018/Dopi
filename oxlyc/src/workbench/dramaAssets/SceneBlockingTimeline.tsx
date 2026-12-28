import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { useState } from 'react'
import type { SceneBlockingPatch, SceneBlockingRecord, SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { blockingShotNumberKey, describeFrame, type resolveBlockingShotUsage } from '../../../electron/shared/blockingShot'
import { blockingShotSequence } from '../../../electron/shared/blockingShotOrder'
import { blockingContinuitySuggestions } from '../../../electron/shared/blockingContinuitySuggestions'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

type Snapshot = SceneBlockingSnapshot & { record: SceneBlockingRecord }
export type EndpointPatch = NonNullable<SceneBlockingPatch['shotEndpoints']>
type Shot = GenerationCanvasNode
type Props = {
  snapshot: Snapshot; shots: Shot[]; locked: boolean; usageByShot: ReadonlyMap<string, Usage>
  onEndpoints(patch: EndpointPatch, saved?: () => void): void
}
type Slot = 'A' | 'B'
const diagramName = (slot: Slot) => slot === 'A' ? i18n.t('runtime.sceneBlocking.openingDiagram') : i18n.t('runtime.sceneBlocking.movedDiagram')
const shotName = (shot: Shot) => shot.title || shot.id
const canUse = (snapshot: Snapshot, slot: Slot) => Boolean((slot === 'A' || snapshot.record.movement.trim()) && describeFrame(snapshot.record[slot]))
const ready = (snapshot: Snapshot, slot: Slot) => slot === 'A' ? snapshot.readyA : snapshot.readyB
function frameName(snapshot: Snapshot, slot: Slot) {
  return diagramName(slot) + (ready(snapshot, slot) ? '' : i18n.t('runtime.sceneBlocking.textOnly'))
}
type Usage = ReturnType<typeof resolveBlockingShotUsage>
type Endpoint = NonNullable<Usage['endpoints']>['start']
function sourceName(point: Endpoint) {
  if (point.unavailable) return point.reason === 'not-adjacent' ? i18n.t('runtime.sceneBlocking.notAdjacent') : i18n.t('runtime.sceneBlocking.pendingPosition')
  if (point.source === 'omitted' || point.omitted) return i18n.t('runtime.sceneBlocking.noReference')
  if (point.source === 'previous') return i18n.t('runtime.sceneBlocking.previous') + (point.slot ? ' · ' + diagramName(point.slot) : '')
  if (point.source === 'start') return i18n.t('runtime.sceneBlocking.sameOpening') + (point.slot ? ' · ' + diagramName(point.slot) : '')
  if (point.slot) return diagramName(point.slot)
  if (point.source === 'script') return i18n.t('runtime.sceneBlocking.fromScript')
  if (point.source === 'timing') return i18n.t('runtime.sceneBlocking.fromStoryboard')
  if (point.source === 'scene') return i18n.t('runtime.sceneBlocking.fromScene')
  if (point.source === 'shot') return i18n.t('runtime.sceneBlocking.fromShot')
  return i18n.t('runtime.sceneBlocking.undecided')
}

function ShotRow({ snapshot, usageByShot, shot, previous, next, locked, onEndpoints, select }: Props & {
  shot: Shot; previous?: Shot; next?: Shot; select?(id: string): void
}) {
  const { t } = useTranslation()
  const usage = usageByShot.get(shot.id)
  const configured = snapshot.record.shotEndpoints?.[shot.id]
  const endpoints = usage?.endpoints
  const nextLink = next && snapshot.record.shotEndpoints?.[next.id]?.start
  const linked = typeof nextLink === 'object' && nextLink?.fromShotId === shot.id
  return <article className="blocking-timeline-row" aria-label={shotName(shot)}>
    {select && <div className="blocking-timeline-title"><strong>{shotName(shot)}</strong>
      <button type="button" onClick={() => select(shot.id)}>{t('runtime.sceneBlocking.viewNotes')}</button></div>}
    <div className="blocking-timeline-points">
      {(['start', 'end'] as const).map(side => {
        const point = endpoints?.[side]
        const value = configured?.[side]
        const label = side === 'start' ? t('runtime.sceneBlocking.opening') : t('runtime.sceneBlocking.ending')
        const orphan = typeof value === 'object' && value !== null && previous?.id !== value.fromShotId
        const current = typeof value === 'object' && value !== null ? orphan ? 'orphan' : 'previous' : value || ''
        const slot = point?.slot
        return <div key={side} className="blocking-timeline-point">
          <div className="blocking-timeline-point-heading"><span>{label}</span>{slot && ready(snapshot, slot) && snapshot.record[slot].image?.url &&
            <img src={snapshot.record[slot].image?.url} alt={diagramName(slot)} loading="lazy" />}</div>
          <select aria-label={shotName(shot) + ' · ' + label} disabled={locked} value={current} onChange={ev => {
            const choice = ev.target.value
            if (choice === 'previous' && !previous) return
            if (side === 'start') {
              const start = choice === 'previous' && previous ? { fromShotId: previous.id } : choice === 'A' || choice === 'B' || choice === 'script' || choice === 'none' ? choice : null
              onEndpoints({ [shot.id]: { start } })
            } else {
              const end = choice === 'A' || choice === 'B' || choice === 'start' || choice === 'script' || choice === 'none' ? choice : null
              onEndpoints({ [shot.id]: { end } })
            }
          }}>
            <option value="">{!current && point ? point.source === 'none' ? t('runtime.sceneBlocking.unset') : sourceName(point) : t('runtime.sceneBlocking.restoreDefault')}</option>
            {(['A', 'B'] as const).filter(part => part === 'A' || canUse(snapshot, part) || current === part).map(part =>
              <option key={part} value={part} disabled={!canUse(snapshot, part)}>{frameName(snapshot, part)}</option>)}
            <option value="script">{t('runtime.sceneBlocking.scriptAndStoryboard')}</option>
            {side === 'start' && previous && <option value="previous">{t('runtime.sceneBlocking.previousEnd')}</option>}
            {orphan && <option value="orphan" disabled>{t('runtime.sceneBlocking.brokenLink')}</option>}
            {side === 'end' && <option value="start">{t('runtime.sceneBlocking.keepOpening')}</option>}
            <option value="none">{t('runtime.sceneBlocking.noReference')}</option>
          </select>
          {point && <small title={point.text || undefined}>{point.source === 'previous' && previous && point.reason === 'no-position'
            ? t('runtime.sceneBlocking.waitingForEnd', { name: shotName(previous) })
            : point.unavailable || point.omitted ? sourceName(point) : point.source === 'previous' && previous
            ? t('runtime.sceneBlocking.matchEnd', { name: shotName(previous) }) + (slot ? ' · ' + diagramName(slot) : '')
            : point.source === 'start' && slot ? t('runtime.sceneBlocking.matchOpening') + ' ' + diagramName(slot) : point.text}</small>}
        </div>
      })}
    </div>
    {shot.locked && <small>{t('runtime.sceneBlocking.lockedVideo')}</small>}
    {next && <div className="blocking-timeline-cut">{linked ? <small>{t('runtime.sceneBlocking.linkedNext', { name: shotName(next) })}</small> :
      <button type="button" disabled={locked} onClick={() => onEndpoints({ [next.id]: { start: { fromShotId: shot.id } } })}>
        {t('runtime.sceneBlocking.linkNext')}</button>}</div>}
  </article>
}

export function BlockingTimeline({ selectedId, select, ...props }: Props & { selectedId?: string; select(id: string): void }) {
  const { t } = useTranslation()
  const { shots, snapshot, locked, onEndpoints } = props
  const entries = blockingShotSequence(shots, snapshot.sceneId)
  const suggestions = !selectedId ? blockingContinuitySuggestions(snapshot, shots) : undefined
  return <section className="blocking-timeline" role="group" aria-label={t('runtime.sceneBlocking.videoUsage')}>
    <small>{t('runtime.sceneBlocking.saveNow')}</small>
    {!selectedId && entries.some((entry, index) => index > 0 && !entry.previous) &&
      <small>{t('runtime.sceneBlocking.shotOrder')}</small>}
    {!!suggestions?.count && <details className="blocking-timeline-suggestions">
      <summary>{t('runtime.sceneBlocking.suggestions', { count: suggestions.count })}</summary>
      {entries.map(({ shot }) => {
        const p = suggestions.shotEndpoints[shot.id]
        if (!p) return null
        const describe = (v: unknown) => v === 'A' || v === 'B' ? diagramName(v) : v === 'start' ? t('runtime.sceneBlocking.keepStart') : t('runtime.sceneBlocking.previousEnd')
        return <div key={shot.id}>{shotName(shot)} · {[p.start && t('runtime.sceneBlocking.useForOpening', { choice: describe(p.start) }), p.end && t('runtime.sceneBlocking.useForEnd', { choice: describe(p.end) })].filter(Boolean).join(t('runtime.sceneBlocking.separator'))}</div>
      })}
      <button type="button" disabled={locked} onClick={() => onEndpoints(suggestions.shotEndpoints)}>{t('runtime.sceneBlocking.applySuggestions')}</button>
    </details>}
    <div className={'blocking-timeline-rows' + (!selectedId && entries.length > 3 ? ' is-long' : '')}>{entries.filter(({ shot }) => !selectedId || shot.id === selectedId).map(entry =>
      <ShotRow key={entry.shot.id} {...props} {...entry} select={selectedId ? undefined : select} />)}</div>
  </section>
}

export function BlockingFrameAssignment({ slot, initialId, interactions, done }: {
  slot: Slot; initialId?: string; interactions: Props; done(): void
}) {
  const { t } = useTranslation()
  const { snapshot, shots, locked, onEndpoints } = interactions
  const entries = blockingShotSequence(shots, snapshot.sceneId)
  const [targetId, setTargetId] = useState(initialId || (entries.length === 1 ? entries[0].shot.id : ''))
  const [number, setNumber] = useState('1')
  const [edge, setEdge] = useState<'start'|'end'|'cut'>('start')
  const target = entries.find(({ shot }) => shot.id === targetId)
  const key = shots.length ? target?.shot.id : blockingShotNumberKey(number)
  return <fieldset className="blocking-frame-assignment" disabled={locked}>
    <legend>{t('runtime.sceneBlocking.applyNotesFrom', { name: diagramName(slot) })}</legend>
    {shots.length ? <label>{t('runtime.sceneBlocking.targetVideo')}<select value={targetId} onChange={e => { setTargetId(e.target.value); if (edge === 'cut') setEdge('end') }}>
      <option value="">{t('runtime.sceneBlocking.chooseNode')}</option>
      {entries.map(({ shot }) => <option key={shot.id} value={shot.id}>{shotName(shot)}</option>)}
    </select></label> : <label>{t('runtime.sceneBlocking.reserveShot')}<input type="number" min={1} value={number} onChange={e => setNumber(e.target.value)} /></label>}
    <label>{t('runtime.sceneBlocking.applyAt')}<select value={edge} onChange={e => setEdge(e.target.value as typeof edge)}>
      <option value="start">{t('runtime.sceneBlocking.shotStart')}</option><option value="end">{t('runtime.sceneBlocking.shotEnd')}</option>
      {target?.next && <option value="cut">{t('runtime.sceneBlocking.shotEndNext')}</option>}
    </select></label>
    {edge === 'cut' && target?.next && <small>{t('runtime.sceneBlocking.cut', { from: shotName(target.shot), to: shotName(target.next) })}</small>}
    <small>{shots.length ? t('runtime.sceneBlocking.notesOnly') : t('runtime.sceneBlocking.applyOnCreation')}</small>
    <div className="blocking-cue-actions"><button type="button" disabled={!key || edge === 'cut' && !target?.next} onClick={() => {
      if (!key || edge === 'cut' && !target?.next) return
      const patch: EndpointPatch = { [key]: edge === 'start' ? { start: slot } : { end: slot } }
      if (edge === 'cut' && target?.next) patch[target.next.id] = { start: { fromShotId: key } }
      onEndpoints(patch, done)
    }}>{t('runtime.sceneBlocking.applyShot')}</button>
    <button type="button" onClick={done}>{t('runtime.sceneBlocking.collapse')}</button></div>
  </fieldset>
}
