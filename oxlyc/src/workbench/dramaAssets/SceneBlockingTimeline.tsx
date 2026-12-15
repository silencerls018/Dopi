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
const names = { A: '开场图 A', B: '走位后图 B' }
const shotName = (shot: Shot) => shot.title || shot.id
const canUse = (snapshot: Snapshot, slot: Slot) => Boolean((slot === 'A' || snapshot.record.movement.trim()) && describeFrame(snapshot.record[slot]))
const ready = (snapshot: Snapshot, slot: Slot) => slot === 'A' ? snapshot.readyA : snapshot.readyB
function frameName(snapshot: Snapshot, slot: Slot) {
  return names[slot] + (ready(snapshot, slot) ? '' : '（仅站位文字）')
}
type Usage = ReturnType<typeof resolveBlockingShotUsage>
type Endpoint = NonNullable<Usage['endpoints']>['start']
function sourceName(point: Endpoint) {
  if (point.unavailable) return point.reason === 'not-adjacent' ? '原来衔接的两镜已不相邻，请重新选择' : '所选站位待补充'
  if (point.source === 'omitted' || point.omitted) return '不引用站位'
  if (point.source === 'previous') return '接上一镜' + (point.slot ? ' · ' + names[point.slot] : '')
  if (point.source === 'start') return '跟随本镜开场' + (point.slot ? ' · ' + names[point.slot] : '')
  if (point.slot) return names[point.slot]
  if (point.source === 'script') return '来自本镜剧本'
  if (point.source === 'timing') return '来自本镜分镜'
  if (point.source === 'scene') return '来自本场通用设置'
  if (point.source === 'shot') return '来自单镜设置'
  return '待确定'
}

function ShotRow({ snapshot, usageByShot, shot, previous, next, locked, onEndpoints, select }: Props & {
  shot: Shot; previous?: Shot; next?: Shot; select?(id: string): void
}) {
  const usage = usageByShot.get(shot.id)
  const configured = snapshot.record.shotEndpoints?.[shot.id]
  const endpoints = usage?.endpoints
  const nextLink = next && snapshot.record.shotEndpoints?.[next.id]?.start
  const linked = typeof nextLink === 'object' && nextLink?.fromShotId === shot.id
  return <article className="blocking-timeline-row" aria-label={shotName(shot)}>
    {select && <div className="blocking-timeline-title"><strong>{shotName(shot)}</strong>
      <button type="button" onClick={() => select(shot.id)}>查看站位文字</button></div>}
    <div className="blocking-timeline-points">
      {(['start', 'end'] as const).map(side => {
        const point = endpoints?.[side]
        const value = configured?.[side]
        const label = side === 'start' ? '开场' : '结尾'
        const orphan = typeof value === 'object' && value !== null && previous?.id !== value.fromShotId
        const current = typeof value === 'object' && value !== null ? orphan ? 'orphan' : 'previous' : value || ''
        const slot = point?.slot
        return <div key={side} className="blocking-timeline-point">
          <div className="blocking-timeline-point-heading"><span>{label}</span>{slot && ready(snapshot, slot) && snapshot.record[slot].image?.url &&
            <img src={snapshot.record[slot].image?.url} alt={names[slot]} loading="lazy" />}</div>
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
            <option value="">{!current && point ? point.source === 'none' ? '尚未设置' : sourceName(point) : '恢复默认设置'}</option>
            {(['A', 'B'] as const).filter(part => part === 'A' || canUse(snapshot, part) || current === part).map(part =>
              <option key={part} value={part} disabled={!canUse(snapshot, part)}>{frameName(snapshot, part)}</option>)}
            <option value="script">按本镜剧本与分镜</option>
            {side === 'start' && previous && <option value="previous">接上一镜结尾</option>}
            {orphan && <option value="orphan" disabled>原衔接已断开</option>}
            {side === 'end' && <option value="start">保持本镜开场站位</option>}
            <option value="none">不引用站位</option>
          </select>
          {point && <small title={point.text || undefined}>{point.source === 'previous' && previous && point.reason === 'no-position'
            ? '等待「' + shotName(previous) + '」确定结尾'
            : point.unavailable || point.omitted ? sourceName(point) : point.source === 'previous' && previous
            ? '接「' + shotName(previous) + '」结尾' + (slot ? ' · ' + names[slot] : '')
            : point.source === 'start' && slot ? '跟随开场 · ' + names[slot] : point.text}</small>}
        </div>
      })}
    </div>
    {shot.locked && <small>视频节点已锁定，解锁后同步文字。</small>}
    {next && <div className="blocking-timeline-cut">{linked ? <small>已衔接「{shotName(next)}」开场</small> :
      <button type="button" disabled={locked} onClick={() => onEndpoints({ [next.id]: { start: { fromShotId: shot.id } } })}>
        让下一镜接此结尾</button>}</div>}
  </article>
}

export function BlockingTimeline({ selectedId, select, ...props }: Props & { selectedId?: string; select(id: string): void }) {
  const { shots, snapshot, locked, onEndpoints } = props
  const entries = blockingShotSequence(shots, snapshot.sceneId)
  const suggestions = !selectedId ? blockingContinuitySuggestions(snapshot, shots) : undefined
  return <section className="blocking-timeline" role="group" aria-label="本场视频节点的站位用法">
    <small>选择后立即保存，只同步站位文字。相邻两镜可以共用同一个结尾。</small>
    {!selectedId && entries.some((entry, index) => index > 0 && !entry.previous) &&
      <small>有些镜头的先后顺序还不明确，可先分别分配站位。镜号连续且唯一时，可以直接衔接。</small>}
    {!!suggestions?.count && <details className="blocking-timeline-suggestions">
      <summary>查看剧本建议（{suggestions.count} 个节点）</summary>
      {entries.map(({ shot }) => {
        const p = suggestions.shotEndpoints[shot.id]
        if (!p) return null
        const describe = (v: unknown) => v === 'A' || v === 'B' ? names[v] : v === 'start' ? '保持开场站位' : '接上一镜结尾'
        return <div key={shot.id}>{shotName(shot)} · {[p.start && '开场用' + describe(p.start), p.end && '结尾用' + describe(p.end)].filter(Boolean).join('，')}</div>
      })}
      <button type="button" disabled={locked} onClick={() => onEndpoints(suggestions.shotEndpoints)}>应用剧本建议</button>
    </details>}
    <div className={'blocking-timeline-rows' + (!selectedId && entries.length > 3 ? ' is-long' : '')}>{entries.filter(({ shot }) => !selectedId || shot.id === selectedId).map(entry =>
      <ShotRow key={entry.shot.id} {...props} {...entry} select={selectedId ? undefined : select} />)}</div>
  </section>
}

export function BlockingFrameAssignment({ slot, initialId, interactions, done }: {
  slot: Slot; initialId?: string; interactions: Props; done(): void
}) {
  const { snapshot, shots, locked, onEndpoints } = interactions
  const entries = blockingShotSequence(shots, snapshot.sceneId)
  const [targetId, setTargetId] = useState(initialId || (entries.length === 1 ? entries[0].shot.id : ''))
  const [number, setNumber] = useState('1')
  const [edge, setEdge] = useState<'start'|'end'|'cut'>('start')
  const target = entries.find(({ shot }) => shot.id === targetId)
  const key = shots.length ? target?.shot.id : blockingShotNumberKey(number)
  return <fieldset className="blocking-frame-assignment" disabled={locked}>
    <legend>应用{names[slot]}的站位文字</legend>
    {shots.length ? <label>目标视频节点<select value={targetId} onChange={e => { setTargetId(e.target.value); if (edge === 'cut') setEdge('end') }}>
      <option value="">选择节点…</option>
      {entries.map(({ shot }) => <option key={shot.id} value={shot.id}>{shotName(shot)}</option>)}
    </select></label> : <label>预留镜头编号<input type="number" min={1} value={number} onChange={e => setNumber(e.target.value)} /></label>}
    <label>应用位置<select value={edge} onChange={e => setEdge(e.target.value as typeof edge)}>
      <option value="start">本镜开场</option><option value="end">本镜结尾</option>
      {target?.next && <option value="cut">本镜结尾，并接下一镜开场</option>}
    </select></label>
    {edge === 'cut' && target?.next && <small>「{shotName(target.shot)}」结尾 →「{shotName(target.next)}」开场</small>}
    <small>{shots.length ? '站位文字会写入视频节点的「素材引用」。如需同时引用图片，请在节点中用 @ 选择。' : '创建本场对应镜号的视频节点后会自动带入站位文字。'}</small>
    <div className="blocking-cue-actions"><button type="button" disabled={!key || edge === 'cut' && !target?.next} onClick={() => {
      if (!key || edge === 'cut' && !target?.next) return
      const patch: EndpointPatch = { [key]: edge === 'start' ? { start: slot } : { end: slot } }
      if (edge === 'cut' && target?.next) patch[target.next.id] = { start: { fromShotId: key } }
      onEndpoints(patch, done)
    }}>应用到镜头</button>
    <button type="button" onClick={done}>收起</button></div>
  </fieldset>
}
