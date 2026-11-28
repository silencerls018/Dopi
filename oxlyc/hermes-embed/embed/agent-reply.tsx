import { useContext } from 'react'
import { MessagePrimitive, useAuiState } from '@assistant-ui/react'
import { SystemMessage as NativeSystemMessage } from '@/components/assistant-ui/thread/system-message'
import { MarkdownTextContent } from '@/components/assistant-ui/markdown-text'
import { MessageTimelineTimestamp } from '@/components/assistant-ui/thread/timeline-timestamp'
import { AgentReplyContext } from './agent-reply-context'
const titles: Record<string, string> = { 'film-director': '导演', gaffer: '表演指导', cinematographer: '摄影指导', 'production-designer': '美术', screenwriter: '编剧' }

export function EmbeddedSystemMessage() {
  const id = useAuiState(state => state.message.id)
  const context = useContext(AgentReplyContext)
  const display = context.messages[id]
  if (!display) return <NativeSystemMessage />
  return <MessagePrimitive.Root className="my-2 flex w-full min-w-0 flex-col gap-3" data-role="system" data-slot="oxlyc-agent-replies">
    {display.replies.map(reply => <section key={`${reply.deliveryId}:${reply.processId}`} className="rounded-lg border border-(--ui-stroke-tertiary) bg-background p-4" data-oxlyc-agent-reply={reply.target || 'unverified'}>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <strong>{reply.target ? `${titles[reply.target] || `@${reply.target}`} · ${reply.failed ? '消息投递结果' : '岗位回复'}` : '岗位消息 · 来源待核实'}</strong>
        <MessageTimelineTimestamp />
        {context.openProfile && reply.target && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(reply.target) ? <button type="button" className="ml-auto underline" onClick={() => { if (reply.target) context.openProfile?.(reply.target) }}>打开{titles[reply.target] || reply.target}对话</button> : null}
      </div>
      <div className="min-w-0 break-words text-sm leading-6"><MarkdownTextContent isRunning={false} text={reply.text || '本次投递未返回正文。'} /></div>
    </section>)}
    {display.retainProcessLog ? <NativeSystemMessage /> : null}
  </MessagePrimitive.Root>
}
