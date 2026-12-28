import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { useEffect, useRef, useState } from 'react'
import type { BlockingPhase, SceneBlockingRecord, SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { blockingVideoCue, hasReadyShotDiagramReference, blockingPhaseCue, blockingShotKeys, blockingShotNumberKey, describeFrame, parseBlockingShotNumberKey, resolveBlockingShotUsage, sceneBlockingCueKey } from '../../../electron/shared/blockingShot'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { BlockingTimeline, BlockingFrameAssignment, type EndpointPatch } from './SceneBlockingTimeline'
import { BlockingShotPicture, type ShotPictureProps } from './BlockingShotPicture'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

type Slot = 'A' | 'B'
type Assignment = Pick<SceneBlockingRecord, 'bindings' | 'shotPositions'>
type Positions = { start: string; end?: string }
type Props = ShotPictureProps & {
  snapshot: SceneBlockingSnapshot & { record: SceneBlockingRecord }
  shots: GenerationCanvasNode[]
  usageByShot: ReadonlyMap<string, ReturnType<typeof resolveBlockingShotUsage>>
  nodeId?: string
  frameSlot?: Slot
  onFrameDone(): void
  onEndpoints(patch: EndpointPatch, saved?: () => void): void
  locked: boolean
  onSave(next: Assignment, clearedEndpoints: string[]): void
}
const phases: Record<Slot, Record<Slot, BlockingPhase>> = {
  A: { A: 'A', B: 'transition' }, B: { A: 'reverse', B: 'B' },
}
const startSlot = (phase?: BlockingPhase): Slot => phase === 'B' || phase === 'reverse' || phase === 'B-script' ? 'B' : 'A'
const endSlot = (phase?: BlockingPhase): Slot | 'script' => phase === 'B-script' || phase === 'A-script' ? 'script' :
  phase === 'B' || phase === 'transition' ? 'B' : 'A'
const hasAssignment = (record: SceneBlockingRecord, key: string) => Object.prototype.hasOwnProperty.call(record.bindings, key) ||
  Object.prototype.hasOwnProperty.call(record.shotPositions ?? {}, key) || Object.prototype.hasOwnProperty.call(record.shotEndpoints ?? {}, key)
function assign(record: SceneBlockingRecord, key: string, cleared: string[], phase?: BlockingPhase, custom?: Positions): Assignment {
  const bindings = { ...record.bindings }
  const shotPositions = { ...record.shotPositions }
  for (const previous of cleared) { delete bindings[previous]; delete shotPositions[previous] }
  if (phase) bindings[key] = phase
  if (custom) shotPositions[key] = custom
  return { bindings, shotPositions }
}

function usageLabel({ cue, source, phase, endSource, endPending }: ReturnType<typeof resolveBlockingShotUsage>) {
  if (!cue) return i18n.t('runtime.sceneBlocking.notMatched')
  if (source === 'script') return i18n.t('runtime.sceneBlocking.shotScript')
  if (source === 'timing') return i18n.t('runtime.sceneBlocking.lastPanel')
  const origin = source === 'scene' ? i18n.t('runtime.sceneBlocking.sceneDefault') : i18n.t('runtime.sceneBlocking.shotSetting')
  if (!phase) return origin + ' ' + i18n.t('runtime.sceneBlocking.customSuffix')
  if (endSlot(phase) === 'script') return startSlot(phase) + ' ' + i18n.t('runtime.sceneBlocking.asOpening') + ' ' +
    (endPending ? i18n.t('runtime.sceneBlocking.undecidedEnd') : endSource === 'timing' ? i18n.t('runtime.sceneBlocking.lastStoryboardEnd') : i18n.t('runtime.sceneBlocking.scriptEnd'))
  return origin + ' · ' + (phase === 'A' || phase === 'B' ? i18n.t('runtime.sceneBlocking.bothUse') + ' ' + phase : startSlot(phase) + ' → ' + endSlot(phase))
}

function CueForm({ snapshot, scopeKey, keys, owned, shot, shots, locked, onSave, initial }: Pick<Props,'snapshot'|'shots'|'locked'|'onSave'> & {
  scopeKey: string; keys: string[]; owned: string[]; shot?: GenerationCanvasNode; initial?: ReturnType<typeof resolveBlockingShotUsage>
}) {
  const { t } = useTranslation()
  const record = snapshot.record
  const previous = owned.find(key => hasAssignment(record, key))
  const existing = previous ? record.shotPositions?.[previous] : undefined
  const phase = previous ? record.bindings[previous] : undefined
  const hasEndpoints = owned.some(key => record.shotEndpoints?.[key])
  const [mode, setMode] = useState<'frames'|'custom'|'inherit'|'current'>(() => {
    if (hasEndpoints) return shot ? 'custom' : 'current'
    if (phase) return 'frames'
    if (existing || shot) return 'custom'
    return scopeKey === sceneBlockingCueKey ? 'frames' : 'inherit'
  })
  const [start, setStart] = useState<Slot>(startSlot(phase))
  const [end, setEnd] = useState<Slot | 'script'>(!phase && scopeKey === sceneBlockingCueKey && blockingPhaseCue(snapshot, 'transition') ? 'B' : endSlot(phase))
  const [opening, setOpening] = useState(initial?.start ?? existing?.start ?? '')
  const [closing, setClosing] = useState(initial ? (initial.end === initial.start ? '' : initial.end ?? '') : existing?.end ?? '')
  const [status, setStatus] = useState('')
  const preview = useRef<HTMLTextAreaElement>(null)
  const seeded = useRef(!!existing || !!initial)
  const selectedPhase: BlockingPhase | undefined = mode !== 'frames' ? undefined : end === 'script' ? (start === 'A' ? 'A-script' : 'B-script') : phases[start][end]
  const custom = mode === 'custom' && opening.trim()
    ? { start: opening.trim(), ...(closing.trim() ? { end: closing.trim() } : {}) } : undefined
  const next = assign(record, scopeKey, owned, selectedPhase, custom)
  const shotEndpoints = { ...record.shotEndpoints }
  for (const key of owned) delete shotEndpoints[key]
  const projected = mode === 'current' ? snapshot : { ...snapshot, record: { ...record, ...next, shotEndpoints } }
  const usage = resolveBlockingShotUsage(projected, keys, shot, shots, 'assigned')
  const cue = mode === 'custom' && !custom ? '' : blockingVideoCue(usage.cue)
  const waitingForEnd = usage.endPending || (mode === 'frames' && end === 'script' && !shot)
  const pendingText = shot ? t('runtime.sceneBlocking.unclearEnd') :
    t('runtime.sceneBlocking.saveOpening')
  const vacant = mode === 'custom' ? t('runtime.sceneBlocking.emptyEnd') :
    mode === 'frames' ? t('runtime.sceneBlocking.noPositions') : t('runtime.sceneBlocking.noNotes')
  function changeMode(nextMode: typeof mode) {
    if (nextMode === 'custom' && !seeded.current) {
      const first = usage.start ?? ''
      const last = usage.end ?? ''
      setOpening(first); setClosing(last === first ? '' : last); seeded.current = true
    }
    setMode(nextMode)
  }
  async function copy(ownerDocument: Document) {
    try {
      if (!await copyTextToClipboard(cue, ownerDocument)) throw new Error()
      setStatus(t('runtime.sceneBlocking.copied'))
    } catch {
      const details = preview.current?.closest('details')
      if (details) details.open = true
      preview.current?.focus(); preview.current?.select()
      setStatus(t('runtime.sceneBlocking.selectedCopy'))
    }
  }
  return <div className="blocking-cue-form" onChange={() => setStatus('')}>
    <fieldset disabled={locked} className="blocking-cue-fields"><label>{t('runtime.sceneBlocking.textSource')}<select value={mode} onChange={e => changeMode(e.target.value as typeof mode)}>
      {hasEndpoints && <option value="current">{t('runtime.sceneBlocking.currentBlocking')}</option>}
      {(!shot || previous) && <option value="inherit">{scopeKey === sceneBlockingCueKey ? t('runtime.sceneBlocking.clearScene') : t('runtime.sceneBlocking.clearShot')}</option>}
      <option value="frames">{t('runtime.sceneBlocking.setEndpoints')}</option><option value="custom">{t('runtime.sceneBlocking.customNotes')}</option>
    </select></label>
    {mode === 'frames' && <div className="blocking-cue-endpoints">
      <label>{t('runtime.sceneBlocking.openingPositions')}<select aria-label={t('runtime.sceneBlocking.openingPositions')} value={start} onChange={e => setStart(e.target.value as Slot)}><option value="A">{t('runtime.sceneBlocking.startA')}</option><option value="B">{t('runtime.sceneBlocking.movedB')}</option></select></label>
      <label>{t('runtime.sceneBlocking.endingPositions')}<select aria-label={t('runtime.sceneBlocking.endingPositions')} value={end} onChange={e => setEnd(e.target.value as Slot | 'script')}><option value="A">{t('runtime.sceneBlocking.startA')}</option><option value="B">{t('runtime.sceneBlocking.movedB')}</option><option value="script">{t('runtime.sceneBlocking.scriptAndStoryboard')}</option></select></label>
    </div>}
    {mode === 'custom' && <div className="blocking-cue-endpoints">
      <label>{t('runtime.sceneBlocking.startPositions')}<textarea rows={2} value={opening} maxLength={16000} placeholder={t('runtime.sceneBlocking.examplePosition')} onChange={e => setOpening(e.target.value)} /></label>
      <label>{t('runtime.sceneBlocking.endPositions')}<textarea rows={2} value={closing} maxLength={16000} placeholder={t('runtime.sceneBlocking.sameAsOpening')} onChange={e => setClosing(e.target.value)} /></label>
    </div>}</fieldset>
    <details className="blocking-text-preview" open={!shot}>
      <summary>{t('runtime.sceneBlocking.previewReferences')}</summary>
      <textarea aria-label={t('runtime.sceneBlocking.videoPreview')} readOnly ref={preview} rows={4} value={cue} placeholder={vacant} />
    </details>
    {waitingForEnd ? <small role="status">{pendingText}</small> : shot && cue && mode === 'frames' && <small>{usageLabel(usage)}</small>}
    {shot && mode !== 'inherit' && mode !== 'current' && <small>{shot.locked ? t('runtime.sceneBlocking.lockedNotes') :
      hasEndpoints ? t('runtime.sceneBlocking.replaceNotes') : t('runtime.sceneBlocking.syncNotes')}</small>}
    <div className="blocking-cue-actions">
      <button type="button" className="blocking-primary" disabled={!scopeKey || locked || mode === 'current' || (mode === 'custom' && !custom) || (!previous && mode === 'inherit') || (mode === 'frames' && !cue && !(waitingForEnd && describeFrame(record[start])))} onClick={() => onSave(next, owned)}>{t('runtime.sceneBlocking.saveNotes')}</button>
      <button type="button" disabled={!cue || waitingForEnd} onClick={event => void copy(event.currentTarget.ownerDocument)}>{t('runtime.sceneBlocking.copyNotes')}</button>
      {status && <small role="status">{status}</small>}
    </div>
  </div>
}

export function SceneBlockingVideoText({ snapshot, shots, nodes, edges, onDrawShot, usageByShot, nodeId, frameSlot, locked, onSave, onEndpoints, onFrameDone }: Props) {
  const { t } = useTranslation()
  const [selection, setScope] = useState(nodeId ? 'node:' + nodeId : '')
  const panel = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!frameSlot) return
    panel.current?.querySelector<HTMLElement>('.blocking-frame-assignment select, .blocking-frame-assignment input')?.focus()
  }, [frameSlot])
  const missingShot = selection.startsWith('node:') && !shots.some(shot => shot.id === selection.slice(5))
  const scope = missingShot ? '' : selection || (shots.length ? 'overview' : 'scene')
  const [number, setNumber] = useState('1')
  const shot = scope.startsWith('node:') ? shots.find(n => n.id === scope.slice(5)) : undefined
  const numbers = [...new Set([...Object.keys(snapshot.record.bindings), ...Object.keys(snapshot.record.shotPositions || {}), ...Object.keys(snapshot.record.shotEndpoints || {})]
    .map(parseBlockingShotNumberKey).filter((n): n is number => n !== undefined))].sort((a,b) => a-b)
  const scopeKey = scope === 'scene' ? sceneBlockingCueKey : scope === 'number' ? blockingShotNumberKey(number) :
    scope.startsWith('plan:') ? scope.slice(5) : shot?.id || ''
  const keys = shot ? blockingShotKeys(shot, shots, snapshot.record.sceneId) : [scopeKey]
  // Old drafts sometimes stored a binding under an alias. Clear only aliases which exclusively
  // identify this actual node. Numbered plans and scene defaults stay available to later shots.
  const owned = shot ? keys.filter(key => key === shot.id || hasAssignment(snapshot.record,key) &&
    key !== sceneBlockingCueKey && parseBlockingShotNumberKey(key) === undefined &&
    !shots.some(other => other.id !== shot.id && blockingShotKeys(other,shots,snapshot.record.sceneId).includes(key))) : [scopeKey]
  const saved = owned.find(key => hasAssignment(snapshot.record,key))
  const identity = JSON.stringify([scopeKey, saved && snapshot.record.bindings[saved], saved && snapshot.record.shotPositions?.[saved], ...owned.map(key => snapshot.record.shotEndpoints?.[key])])
  const interactions = { snapshot, shots, usageByShot, locked: locked || !!snapshot.sourceIssue, onEndpoints }
  const selectScope = (next: string) => { setEditing(false); setScope(next) }
  const usage = shot && usageByShot.get(shot.id)
  const referenced = !!shot && hasReadyShotDiagramReference(shot, nodes, edges)
  const suggestion = shot && usage?.source === 'none' && !referenced
    ? resolveBlockingShotUsage({ ...snapshot, record: null }, [shot.id], shot, nodes) : undefined
  const position = usage?.cue ? usage : suggestion
  const showSuggestion = !!suggestion?.cue
  const cueForm = scopeKey && <CueForm key={identity} snapshot={snapshot} scopeKey={scopeKey} keys={keys} owned={owned} shot={shot} shots={shots}
    initial={position} locked={interactions.locked} onSave={onSave} />
  return <div ref={panel} className="blocking-shot-settings">
    {frameSlot ? <BlockingFrameAssignment slot={frameSlot} initialId={shot?.id} interactions={interactions} done={onFrameDone} /> :
    <div className="blocking-cue-panel">
      <div className="blocking-cue-scope"><label>{shot ? t('runtime.sceneBlocking.currentShot') : t('runtime.sceneBlocking.scope')}<select value={scope} onChange={e => selectScope(e.target.value)}>
        {missingShot && <option value="" disabled>{t('runtime.sceneBlocking.missingShot')}</option>}
        {shots.length > 0 && <option value="overview">{t('runtime.sceneBlocking.allSceneNodes')}</option>}
        <option value="scene">{t('runtime.sceneBlocking.sceneDefault')}</option>
        {shots.length > 0 && <optgroup label={t('runtime.sceneBlocking.existingVideos')}>{shots.map(n => <option key={n.id} value={'node:' + n.id}>{n.title || n.id}</option>)}</optgroup>}
        {!!numbers.length && <optgroup label={t('runtime.sceneBlocking.reservedNumbers')}>{numbers.map(n => <option key={n} value={'plan:' + blockingShotNumberKey(n)}>{t('runtime.sceneBlocking.shotIndex', { number: n })}</option>)}</optgroup>}
        <option value="number">{t('runtime.sceneBlocking.reserveNumber')}</option>
      </select></label>
      {scope === 'number' && <label>{t('runtime.sceneBlocking.shotNumber')}<input type="number" min="1" value={number} onChange={e => setNumber(e.target.value)} /></label>}</div>
      {scope === 'overview' && <BlockingTimeline {...interactions} select={id => selectScope('node:' + id)} />}
      {shot && <div className="blocking-shot-workspace">
        <BlockingShotPicture key={shot.id} shot={shot} nodes={nodes} edges={edges} onDrawShot={onDrawShot} />
        {editing && !referenced ? <section className="blocking-shot-edit">
          <div className="blocking-frame-heading"><h3>{t('runtime.sceneBlocking.editNotes')}</h3><button type="button" onClick={() => setEditing(false)}>{t('runtime.sceneBlocking.back')}</button></div>
          {cueForm}
        </section> : <section className="blocking-shot-text" aria-label={t('runtime.sceneBlocking.currentNotes')}>
          <h3>{referenced ? t('runtime.sceneBlocking.notes') : t('runtime.sceneBlocking.specifyPositions')}</h3>
          {referenced ? <p>{t('runtime.sceneBlocking.preferDiagram')}</p> : <>
            {showSuggestion && <span className="blocking-suggestion-label">{t('runtime.sceneBlocking.scriptSuggestion')}</span>}
            {position?.cue ? <dl>
              {position.start && <><dt>{position.start === position.end ? t('runtime.sceneBlocking.entireShot') : t('runtime.sceneBlocking.opening')}</dt><dd>{position.start}</dd></>}
              {position.end && position.end !== position.start && <><dt>{t('runtime.sceneBlocking.ending')}</dt><dd>{position.end}</dd></>}
            </dl> : <p>{usage?.endpoints.start.unavailable || usage?.endpoints.end.unavailable ? t('runtime.sceneBlocking.unavailableSource')
              : usage?.endpoints.start.omitted || usage?.endpoints.end.omitted ? t('runtime.sceneBlocking.omitted') : t('runtime.sceneBlocking.addShotNotes')}</p>}
            <small>{shot.locked ? t('runtime.sceneBlocking.unlockToSync') : !shot.prompt?.trim() ? t('runtime.sceneBlocking.emptyPrompt')
              : usage?.cue ? t('runtime.sceneBlocking.applied') : t('runtime.sceneBlocking.applyWillWrite')}</small>
            <div className="blocking-cue-actions">
              {showSuggestion && <button type="button" disabled={interactions.locked} onClick={() => onEndpoints({
                [shot.id]: { ...(suggestion.start && { start: 'script' }), ...(suggestion.end && { end: 'script' }) },
              })}>{t('runtime.sceneBlocking.applyThisShot')}</button>}
              <button type="button" onClick={() => setEditing(true)}>{position?.cue ? t('runtime.sceneBlocking.editNotes') : t('runtime.sceneBlocking.enterNotes')}</button>
            </div>
          </>}
        </section>}
      </div>}
      {shot && <details key={shot.id} className="blocking-endpoint-settings">
        <summary>{t('runtime.sceneBlocking.adjustCut')}</summary>
        <BlockingTimeline {...interactions} selectedId={shot.id} select={id => selectScope('node:' + id)} />
      </details>}
      {scope === 'scene' && <small>{shots.length ? t('runtime.sceneBlocking.shareNotes') :
        t('runtime.sceneBlocking.noVideos', { id: snapshot.sceneId })}</small>}
      {(scope === 'number' || scope.startsWith('plan:')) && <small>{t('runtime.sceneBlocking.reserveHelp')}</small>}
      {!shot && cueForm}
    </div>}
  </div>
}
