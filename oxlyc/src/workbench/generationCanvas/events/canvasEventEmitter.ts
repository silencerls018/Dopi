// 画布事件发射器(harness S5-a 影子日志):action 内部"构造事件→缓冲→批量 append"。
// 影子语义:store 仍是运行真相,事件只旁路记账;CI 属性测试锁 replay(events)≡snapshot,
// 为 S5-b 翻正(日志为唯一真相)铺安全网。
// 纪律(总方案 §4.4):payload 在入口深拷贝成 plain JSON(禁 immer draft 引用)并 freeze;
// 50ms/20 条先到先 flush;bridge 缺失(测试/旧 preload)或 IO 失败一律静默——绝不影响画布。
import { getDesktopBridge } from '../../../desktop/bridge'
import { appendToUndoJournal } from './canvasUndoJournal'
import { getActiveCanvasGestureContext } from './canvasGestureContext'
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity'

export type CanvasShadowEvent = {
  id: string
  source: 'user' | 'agent' | 'runtime'
  txnId: string
  /** agent 提议事务标注(S6-2):整笔撤销与对账按它过滤。 */
  proposalId?: string
  canvasId?: string
  type: string
  payload: Record<string, unknown>
}

const FLUSH_MS = 50
const FLUSH_COUNT = 20

let projectIdProvider: () => string | null = () => null
let buffer: Array<{ projectId: string | null; event: CanvasShadowEvent }> = []
let timer: ReturnType<typeof setTimeout> | null = null
let testSink: ((events: readonly CanvasShadowEvent[]) => void) | null = null

/** Project ownership is captured when the event is emitted, before any switch. */
export function setCanvasEventProjectIdProvider(provider: () => string | null): void {
  projectIdProvider = provider
}

/** S9:记忆卡/prompt 注入读取调用时的活动项目。 */
export function getCanvasEventsProjectId(): string | null {
  return projectIdProvider()
}

/** 测试用:捕获发射的事件(属性测试的对账输入)。 */
export function setCanvasEventSinkForTests(sink: ((events: readonly CanvasShadowEvent[]) => void) | null): void {
  testSink = sink
}

const mintId = () => `evt_${crypto.randomUUID().slice(0, 12)}`

// 该项目日志的最后已知 seq(append 回执维护)——写进项目快照,hydrate 时重放其后的尾巴。
// 注意:回执异步到达,save 可能读到略旧的值 → 尾部重放会重看几条已在快照里的事件,
// 因此 reducer 的全部 case 必须幂等(canvasEventReducer 已逐 case 保证)。
const lastAppliedSeqByProject = new Map<string, number>()
const pendingAppends = new Map<string, Set<Promise<void>>>()

export function getCanvasEventLastSeq(): number {
  return lastAppliedSeqByProject.get(projectIdProvider() || '') || 0
}

/** hydrate 时以快照里的 seq 起步(尾部重放后再被 append 回执推进)。 */
export function seedCanvasEventLastSeq(seq: number, projectId = projectIdProvider() || ''): void {
  lastAppliedSeqByProject.set(projectId, Math.max(0, Number(seq) || 0))
}

function flushNow(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (buffer.length === 0) return
  const batch = buffer
  buffer = []
  const api = getDesktopBridge()?.events
  if (!api) return
  const batches = new Map<string, CanvasShadowEvent[]>()
  for (const { projectId, event } of batch) {
    if (!projectId) continue
    const events = batches.get(projectId) || []
    events.push(event)
    batches.set(projectId, events)
  }
  for (const [projectId, events] of batches) {
    const writes = pendingAppends.get(projectId) ?? new Set<Promise<void>>()
    pendingAppends.set(projectId, writes)
    const write = api.append(projectId, events).then((result) => {
      if (result?.lastSeq) {
        lastAppliedSeqByProject.set(projectId, Math.max(lastAppliedSeqByProject.get(projectId) || 0, result.lastSeq))
      }
    }).catch(() => {})
    writes.add(write)
    void write.finally(() => {
      writes.delete(write)
      if (!writes.size) pendingAppends.delete(projectId)
    })
  }
}

/** A project-wide scene transfer checkpoints both documents after the old source events. */
export async function flushProjectCanvasEvents(projectId: string): Promise<void> {
  flushNow()
  await Promise.all(pendingAppends.get(projectId) ?? [])
}

/**
 * 一次用户手势 = 一个 txnId(undo 的最小单位,§1.1)。
 * 一个 action 调用产生的全部事件经一次 emitCanvasGesture 发出,共享 txnId。
 * S6-2:agent 提议事务经 withCanvasGestureContext 设环境上下文——途经的 action 不传
 * opts 也能统一拿到 source:'agent' + 事务级 txnId/proposalId(显式 opts 仍优先)。
 */
export function emitCanvasGesture(
  events: readonly { type: string; payload: Record<string, unknown> }[],
  opts: { source?: 'user' | 'agent' | 'runtime'; txnId?: string; projectId?: string; historyNavigation?: boolean } = {},
): void {
  if (events.length === 0) return
  const ctx = getActiveCanvasGestureContext()
  const txnId = opts.txnId ?? ctx?.txnId ?? `txn_${crypto.randomUUID().slice(0, 10)}`
  const source = opts.source ?? ctx?.source ?? 'user'
  const proposalId = ctx?.proposalId
  const projectId = opts.projectId ?? projectIdProvider()
  const canvasId = getActiveProjectCanvasIdentity()?.id
  const out = events.map((event) =>
    Object.freeze({
      id: mintId(),
      source,
      txnId,
      ...(proposalId ? { proposalId } : {}),
      ...(canvasId ? { canvasId } : {}),
      type: event.type,
      // 深拷贝成 plain JSON:杜绝 immer draft/共享引用混进日志(§4.4 纪律)。
      payload: JSON.parse(JSON.stringify(event.payload)) as Record<string, unknown>,
    }),
  )
  // S5-b-2:同步喂会话撤销日志(undo=前缀重放的数据源;必须同步,撤销紧跟操作时不能丢)
  appendToUndoJournal(out, opts.historyNavigation)
  testSink?.(out)
  buffer.push(...out.map(event => ({ projectId, event })))
  if (buffer.length >= FLUSH_COUNT) flushNow()
  else if (!timer) timer = setTimeout(flushNow, FLUSH_MS)
}
