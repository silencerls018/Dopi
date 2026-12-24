import React from 'react'
import { IconArrowBackUp, IconArrowUpRight, IconCheck, IconCopy, IconFeather, IconLayoutGrid, IconMovie, IconPaperclip, IconSparkles } from '@tabler/icons-react'
import { OxlycMarkdown } from '../../common/OxlycMarkdown'
import { useWorkbenchStore } from '../../workbenchStore'
import { useAssistantStrings } from './strings'
import type { AgentChat } from './useAgentChat'
import type { CreationMessage } from './history'

const markdown = { img: () => null }

export function StudioWelcome({ scene, selection, suggest }: {
  scene?: string
  selection: boolean
  suggest: (content: string, source: 'selection' | 'scene' | 'auto') => void
}) {
  const ui = useAssistantStrings()
  const ideas = [
    { icon: IconFeather, text: selection ? ui.passage : scene ? ui.subtext : ui.ideas, source: selection ? 'selection' : scene ? 'scene' : 'auto' },
    { icon: IconMovie, text: scene ? ui.prompt.replace('{scene}', scene) : ui.character, source: scene ? 'scene' : 'auto' },
    { icon: IconLayoutGrid, text: ui.canvas, source: 'auto' },
  ] as const
  return <div className="muse-welcome">
    <div className="muse-film" aria-hidden="true">
      <span/><span/><span/>
      <img alt="" src="./brand/film-crane.webp" draggable={false}/>
    </div>
    <h2>{ui.greeting}</h2>
    <p>{ui.tagline}</p>
    <div className="muse-suggestions">
      {ideas.map(({ icon: Icon, text, source }) => <button type="button" key={text} onClick={() => suggest(text, source)}>
        <Icon size={17} stroke={1.65}/><span>{text}</span><IconArrowUpRight size={15} stroke={1.7}/>
      </button>)}
    </div>
  </div>
}

function Reply({ chat, msg, retry }: { chat: AgentChat; msg: CreationMessage; retry: () => void }) {
  const ui = useAssistantStrings()
  const [copied, setCopied] = React.useState(false)
  const live = chat.interactions.get(msg.id)
  const canvas = msg.kind === 'canvas'
  const pending = msg.status === 'pending' || msg.status === 'streaming'
  const busy = !!chat.activity
  const failed = msg.status === 'error'
  const label = msg.action === 'applied' ? (canvas ? ui.canvasDone : ui.applied)
    : msg.action === 'undone' ? ui.undone : msg.action === 'declined' ? ui.declined
    : msg.action === 'expired' || (msg.action === 'proposed' && !live) ? ui.expired : ''
  const copy = async () => {
    try { await navigator.clipboard.writeText(msg.content); setCopied(true) }
    catch { chat.setError(ui.copyError) }
  }
  return <article className="muse-answer" data-status={msg.status}>
    <div className="muse-byline"><IconSparkles size={16} stroke={1.7}/>Dopi
      {msg.label && <small>{msg.label}</small>}{pending && <small role="status">{chat.activity}</small>}
    </div>
    {live?.original && <details><summary>{ui.original}</summary><div>{live.original}</div></details>}
    {(msg.kind === 'chat' || msg.kind === 'review' || canvas) && !pending && !failed
      ? <OxlycMarkdown compact components={markdown}>{msg.content}</OxlycMarkdown>
      : <div className="muse-verbatim">{msg.content}</div>}
    {live?.rows && <section className="muse-preview"><strong><IconLayoutGrid size={15}/>{ui.canvasPreview}</strong>
      {live.rows.map(({ title, detail }, i) => <div key={i}><b>{title}</b>{detail && <p>{detail}</p>}</div>)}
    </section>}
    {live?.hint && <small>{live.hint}</small>}
    {msg.status === 'cancelled' && <small>{ui.stopped}</small>}
    {!pending && <div className="muse-reply-tools">
      {msg.content && !failed && <button type="button" aria-label={copied ? ui.copied : ui.copy} title={copied ? ui.copied : ui.copy}
        onClick={() => void copy()}>{copied ? <IconCheck size={15}/> : <IconCopy size={15}/>}</button>}
      {label && <small>{label}</small>}
      {(failed || msg.status === 'cancelled') && <button type="button" onClick={retry} disabled={busy}>{ui.retry}</button>}
      {canvas && msg.action === 'applied' && <button type="button"
        onClick={() => {
          try {
            if (live?.reveal) live.reveal()
            else useWorkbenchStore.getState().setWorkspaceMode('generation')
          } catch (e) { chat.setError(e instanceof Error ? e.message : ui.expired) }
        }}>{ui.canvasOpen}</button>}
      {live?.undo && <button type="button" disabled={busy} onClick={() => chat.act(msg.id, 'undo')}><IconArrowBackUp size={15}/>{ui.undo}</button>}
      {live?.apply && <>
        <button type="button" disabled={busy} onClick={() => chat.act(msg.id, 'decline')}>{ui.cancel}</button>
        <button type="button" className="muse-primary" disabled={busy} onClick={() => chat.act(msg.id, 'apply')}>
          <IconCheck size={14}/>{canvas ? ui.confirm : msg.kind === 'continue' ? ui.append : ui.apply}
        </button>
      </>}
    </div>}
  </article>
}

export function AssistantFeed({ chat, retry, children }: React.PropsWithChildren<{
  chat: AgentChat; retry: (msg: CreationMessage) => void
}>) {
  const { messages, threadId } = chat.history
  const feed = React.useRef<HTMLDivElement>(null)
  const locked = React.useRef(true)
  React.useLayoutEffect(() => { locked.current = true }, [threadId, messages.length])
  React.useLayoutEffect(() => {
    const el = feed.current
    if (el && messages.length && locked.current) el.scrollTop = el.scrollHeight
  }, [messages, chat.activity])
  return <div ref={feed} className="muse-feed" onScroll={e => {
    const el = e.currentTarget
    locked.current = el.scrollHeight - el.scrollTop - el.clientHeight < 42
  }}>
    {!messages.length ? children : <div className="muse-log" role="log">
      {messages.map((msg, i) => msg.role === 'user'
        ? <div className="muse-request" key={msg.id}>{msg.label && <small><IconPaperclip size={13}/>{msg.label}</small>}{msg.content}</div>
        : <Reply key={msg.id} chat={chat} msg={msg} retry={() => { if (messages[i - 1]) retry(messages[i - 1]) }}/>)}
    </div>}
  </div>
}
