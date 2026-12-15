import { useEffect, useState } from 'react'
import { useStore } from '@nanostores/react'
import type { NativeChatSession } from './native-chat-session'

const seconds = (ms: number) => `${Math.floor(Math.max(0, ms) / 1000)} 秒`
const labels = {
  waiting: '等待模型响应', queued: '模型排队中', retrying: '正在重试',
  reasoning: '正在思考', 'preparing-tool': '准备工具调用', compacting: '正在整理上下文', responding: '正在生成回答',
  tool: '正在执行工具',
}

/** Complements the native transcript and its collapsible reasoning blocks.
 * Provider status is ephemeral UI state; it never becomes an assistant message. */
export function ProviderActivityBar({ chat }: { chat: NativeChatSession }) {
  const state = useStore(chat.$state)
  const activity = useStore(chat.$providerActivity)
  const local = useStore(chat.$execution)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!state.busy) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [state.busy])
  if (!state.busy) return null
  const phase = activity?.phase || local.phase
  const updatedAt = activity?.updatedAt || local.updatedAt
  const quiet = now - updatedAt >= 60_000
  const elapsed = seconds(now - (state.turnStartedAt || activity?.startedAt || now))
  const details: string[] = []
  if (phase === 'queued' && activity) {
    // These are server observations, not a rank or an inferred ETA.
    if (activity.queueElapsedMs !== undefined) details.push(`上报排队用时 ${seconds(activity.queueElapsedMs)}`)
    if (activity.queueCount !== undefined) details.push(`服务端排队数 ${activity.queueCount}`)
    if (activity.queueMaxWaitMs !== undefined) details.push(`排队上限 ${seconds(activity.queueMaxWaitMs)}`)
  }
  if (phase === 'retrying' && activity) {
    if (activity.attempt !== undefined) details.push(`第 ${activity.attempt} 次${activity.maxRetries !== undefined ? ` / 最多 ${activity.maxRetries} 次` : ''}`)
    if (activity.retryDelayMs !== undefined) details.push(`重试间隔 ${seconds(activity.retryDelayMs)}`)
  }
  if (phase === 'tool' && local.tool) details.push(local.tool)
  return <div data-oxlyc-provider-activity className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
    <span role="status" aria-live="polite">{quiet ? `上次状态：${labels[phase]}` : labels[phase]}</span>
    <span>本轮 {elapsed}</span>
    {details.map(detail => <span className="max-w-full truncate" title={detail} key={detail}>{detail}</span>)}
    {quiet && <span>已有 {seconds(now - updatedAt)} 未收到新进展，正在等待更新</span>}
    {phase === 'reasoning' && state.messages.at(-1)?.parts.some(part => part.type === 'reasoning') && <span>模型公开的思考内容可在下方展开</span>}
  </div>
}
