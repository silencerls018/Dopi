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
  if (!cue) return '尚未匹配站位'
  if (source === 'script') return '按本镜剧本'
  if (source === 'timing') return '按本镜最后一段分镜'
  const origin = source === 'scene' ? '本场通用' : '单镜设置'
  if (!phase) return origin + ' · 自定义文字'
  if (endSlot(phase) === 'script') return startSlot(phase) + ' 作开场 · ' +
    (endPending ? '收尾待定' : endSource === 'timing' ? '按最后一段分镜收尾' : '按本镜剧本收尾')
  return origin + ' · ' + (phase === 'A' || phase === 'B' ? '首尾用 ' + phase : startSlot(phase) + ' → ' + endSlot(phase))
}

function CueForm({ snapshot, scopeKey, keys, owned, shot, shots, locked, onSave, initial }: Pick<Props,'snapshot'|'shots'|'locked'|'onSave'> & {
  scopeKey: string; keys: string[]; owned: string[]; shot?: GenerationCanvasNode; initial?: ReturnType<typeof resolveBlockingShotUsage>
}) {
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
  const pendingText = shot ? '本镜原文还没有明确的收尾站位。可补充本镜原文，或选择自定义文字。' :
    '可先保存开场设置。对应视频节点有剧本原文后，会按本镜动作补上收尾。'
  const vacant = mode === 'custom' ? '填写开场站位，收尾留空可沿用开场。' :
    mode === 'frames' ? '所选站位还没有空间描述。可先选「自定义文字」填写。' : '当前没有可沿用的站位文字。'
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
      setStatus('已复制站位文字')
    } catch {
      const details = preview.current?.closest('details')
      if (details) details.open = true
      preview.current?.focus(); preview.current?.select()
      setStatus('已选中预览文字，可用系统复制命令复制。')
    }
  }
  return <div className="blocking-cue-form" onChange={() => setStatus('')}>
    <fieldset disabled={locked} className="blocking-cue-fields"><label>文字来源<select value={mode} onChange={e => changeMode(e.target.value as typeof mode)}>
      {hasEndpoints && <option value="current">当前逐镜站位</option>}
      {(!shot || previous) && <option value="inherit">{scopeKey === sceneBlockingCueKey ? '清除本场通用设置' : '清除单镜设置，沿用本场默认'}</option>}
      <option value="frames">指定开场与收尾</option><option value="custom">自定义文字</option>
    </select></label>
    {mode === 'frames' && <div className="blocking-cue-endpoints">
      <label>开场站位<select aria-label="开场站位" value={start} onChange={e => setStart(e.target.value as Slot)}><option value="A">A · 起始</option><option value="B">B · 调度后</option></select></label>
      <label>收尾站位<select aria-label="收尾站位" value={end} onChange={e => setEnd(e.target.value as Slot | 'script')}><option value="A">A · 起始</option><option value="B">B · 调度后</option><option value="script">按本镜剧本与分镜</option></select></label>
    </div>}
    {mode === 'custom' && <div className="blocking-cue-endpoints">
      <label>开场位置<textarea rows={2} value={opening} maxLength={16000} placeholder="例如：队长站在球门左侧，面向入口" onChange={e => setOpening(e.target.value)} /></label>
      <label>收尾位置<textarea rows={2} value={closing} maxLength={16000} placeholder="留空沿用开场" onChange={e => setClosing(e.target.value)} /></label>
    </div>}</fieldset>
    <details className="blocking-text-preview" open={!shot}>
      <summary>预览写入「素材引用」的文字</summary>
      <textarea aria-label="视频节点文字预览" readOnly ref={preview} rows={4} value={cue} placeholder={vacant} />
    </details>
    {waitingForEnd ? <small role="status">{pendingText}</small> : shot && cue && mode === 'frames' && <small>{usageLabel(usage)}</small>}
    {shot && mode !== 'inherit' && mode !== 'current' && <small>{shot.locked ? '节点已锁定，解锁后同步站位文字。' :
      hasEndpoints ? '保存后将改用这段文字，替换本镜原有的开场和结尾设置。' : '保存后同步到本镜的「素材引用」。'}</small>}
    <div className="blocking-cue-actions">
      <button type="button" className="blocking-primary" disabled={!scopeKey || locked || mode === 'current' || (mode === 'custom' && !custom) || (!previous && mode === 'inherit') || (mode === 'frames' && !cue && !(waitingForEnd && describeFrame(record[start])))} onClick={() => onSave(next, owned)}>保存站位文字</button>
      <button type="button" disabled={!cue || waitingForEnd} onClick={event => void copy(event.currentTarget.ownerDocument)}>复制站位文字</button>
      {status && <small role="status">{status}</small>}
    </div>
  </div>
}

export function SceneBlockingVideoText({ snapshot, shots, nodes, edges, onDrawShot, usageByShot, nodeId, frameSlot, locked, onSave, onEndpoints, onFrameDone }: Props) {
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
      <div className="blocking-cue-scope"><label>{shot ? '当前镜头' : '应用范围'}<select value={scope} onChange={e => selectScope(e.target.value)}>
        {missingShot && <option value="" disabled>原镜头已不可用，请重新选择</option>}
        {shots.length > 0 && <option value="overview">本场节点一览</option>}
        <option value="scene">本场通用</option>
        {shots.length > 0 && <optgroup label="已有视频节点">{shots.map(n => <option key={n.id} value={'node:' + n.id}>{n.title || n.id}</option>)}</optgroup>}
        {!!numbers.length && <optgroup label="已预留镜号">{numbers.map(n => <option key={n} value={'plan:' + blockingShotNumberKey(n)}>第 {n} 镜</option>)}</optgroup>}
        <option value="number">按镜号预留…</option>
      </select></label>
      {scope === 'number' && <label>镜头编号<input type="number" min="1" value={number} onChange={e => setNumber(e.target.value)} /></label>}</div>
      {scope === 'overview' && <BlockingTimeline {...interactions} select={id => selectScope('node:' + id)} />}
      {shot && <div className="blocking-shot-workspace">
        <BlockingShotPicture key={shot.id} shot={shot} nodes={nodes} edges={edges} onDrawShot={onDrawShot} />
        {editing && !referenced ? <section className="blocking-shot-edit">
          <div className="blocking-frame-heading"><h3>编辑站位文字</h3><button type="button" onClick={() => setEditing(false)}>返回</button></div>
          {cueForm}
        </section> : <section className="blocking-shot-text" aria-label="本镜站位文字">
          <h3>{referenced ? '站位文字' : '用文字指定站位'}</h3>
          {referenced ? <p>本镜优先使用已引用的逐镜站位图。移除图片引用后，再按这里的设置同步文字。</p> : <>
            {showSuggestion && <span className="blocking-suggestion-label">本镜剧本建议 · 尚未应用</span>}
            {position?.cue ? <dl>
              {position.start && <><dt>{position.start === position.end ? '全镜' : '开场'}</dt><dd>{position.start}</dd></>}
              {position.end && position.end !== position.start && <><dt>结尾</dt><dd>{position.end}</dd></>}
            </dl> : <p>{usage?.endpoints.start.unavailable || usage?.endpoints.end.unavailable ? '原来的站位来源已不可用，请重新设置开场或结尾。'
              : usage?.endpoints.start.omitted || usage?.endpoints.end.omitted ? '本镜已设置为不引用站位。' : '可以直接写明人物位置。镜头中有人走动时，再补上结尾的位置。'}</p>}
            <small>{shot.locked ? '视频节点已锁定，解锁后同步。' : !shot.prompt?.trim() ? '视频提示词为空，填写后会同步已保存的站位。'
              : usage?.cue ? '已设置，站位文字会同步到本镜的「素材引用」。' : '应用后会写入本镜的「素材引用」。'}</small>
            <div className="blocking-cue-actions">
              {showSuggestion && <button type="button" disabled={interactions.locked} onClick={() => onEndpoints({
                [shot.id]: { ...(suggestion.start && { start: 'script' }), ...(suggestion.end && { end: 'script' }) },
              })}>应用到本镜</button>}
              <button type="button" onClick={() => setEditing(true)}>{position?.cue ? '编辑站位文字' : '填写站位文字'}</button>
            </div>
          </>}
        </section>}
      </div>}
      {shot && <details key={shot.id} className="blocking-endpoint-settings">
        <summary>设置开场、结尾与镜头衔接</summary>
        <BlockingTimeline {...interactions} selectedId={shot.id} select={id => selectScope('node:' + id)} />
      </details>}
      {scope === 'scene' && <small>{shots.length ? '本场视频节点可共用这段文字，单镜设置优先。' :
        '第 ' + snapshot.sceneId + ' 场还没有视频节点。可先按整场剧本准备；原文未写明的位置可作为建议站位，在「自定义文字」中调整。'}</small>}
      {(scope === 'number' || scope.startsWith('plan:')) && <small>可先保存镜号。以后本场出现唯一对应镜号的视频节点时，会自动带入。</small>}
      {!shot && cueForm}
    </div>}
  </div>
}
