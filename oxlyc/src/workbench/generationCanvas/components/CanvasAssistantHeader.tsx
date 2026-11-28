import React from 'react'
import { IconCheck, IconGripVertical, IconHistory, IconPlus, IconSparkles, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { WorkbenchIconButton } from '../../../design'
import { getActiveConversationId, getConversationsRevision, listConversations, listLegacyCanvasConversations, subscribeConversations, switchConversation } from '../../ai/conversationPersistence'
import { threadDisplayTitle, type ConversationThread } from '../../ai/conversationThreads'
import type { CanvasAssistantRuntimeMode } from '../agent/canvasAssistantPreferences'
import { nativeCanvasAgentChoices } from '../agent/nativeCanvasAgents'
import type { NativeCanvasAgent } from '../agent/nativeCanvasClient'

export function CanvasAssistantHeader({ busy, onNewConversation, onCollapse, onPreviewHistory, mode = 'hermes', onModeChange, agent = 'codex', onAgentChange, connectionSettings }: {
  busy: boolean; onNewConversation: () => void; onCollapse: () => void
  onPreviewHistory: (thread: ConversationThread | null) => void
  mode?: CanvasAssistantRuntimeMode; onModeChange?: (mode: CanvasAssistantRuntimeMode) => void
  agent?: NativeCanvasAgent; onAgentChange?: (agent: NativeCanvasAgent) => void
  connectionSettings?: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const [agentsOpen, setAgentsOpen] = React.useState(false)
  const headerRef = React.useRef<HTMLElement>(null)
  const agentTriggerRef = React.useRef<HTMLButtonElement>(null)
  const agentMenuId = React.useId()
  const selectedAgent = nativeCanvasAgentChoices.find(choice => choice.id === agent)!
  React.useEffect(() => { setOpen(false); setAgentsOpen(false) }, [busy, mode, agent])
  React.useEffect(() => {
    if (!agentsOpen && !open) return
    const dismiss = (event: PointerEvent) => { if (!headerRef.current?.contains(event.target as Node)) { setAgentsOpen(false); setOpen(false) } }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [agentsOpen, open])
  React.useSyncExternalStore(subscribeConversations, getConversationsRevision)
  const currentId = getActiveConversationId('generation')
  return <header className="canvas-assistant__header" ref={headerRef} onKeyDown={event => {
    if (event.key === 'Escape' && agentsOpen) { setAgentsOpen(false); agentTriggerRef.current?.focus() }
  }}>
    <div className="canvas-assistant__identity" data-assistant-grip="" tabIndex={0} role="group"
      aria-label={t('generationCommon.workspace.moveAssistant')} title={t('generationCommon.workspace.moveAssistant')}>
      <IconGripVertical size={15} aria-hidden="true" /><strong>画布助手</strong><span className="canvas-assistant__current-agent">{mode === 'native' ? <>{selectedAgent.logo ? <img src={selectedAgent.logo} alt="" /> : <IconSparkles size={16} />}{selectedAgent.name}</> : 'Hermes'}</span></div>
    <div className="canvas-assistant__actions">
      {connectionSettings}
      <WorkbenchIconButton label="新对话" disabled={busy} icon={<IconPlus size={16} />} onClick={() => { onPreviewHistory(null); onNewConversation() }} />
      <WorkbenchIconButton label="会话历史" disabled={busy} icon={<IconHistory size={16} />} onClick={() => { setOpen(!open); setAgentsOpen(false) }} aria-expanded={open} />
      <WorkbenchIconButton label="收起助手" icon={<IconX size={16} />} onClick={onCollapse} />
    </div>
    {onModeChange ? <div className="canvas-assistant__mode-switch" role="group" aria-label="画布助手模式">
      <button className="canvas-assistant__hermes-mode" type="button" aria-label="Hermes 模式" aria-pressed={mode === 'hermes'} disabled={busy} onClick={() => { setAgentsOpen(false); onModeChange('hermes') }}>Hermes</button>
      <div className="canvas-assistant__native-mode" data-selected={mode === 'native'}>
        <button type="button" className="canvas-assistant__native-mode-main" aria-label={onAgentChange ? '选择本机智能体' : '本机智能体模式'} aria-pressed={mode === 'native'} title={mode === 'native' && onAgentChange ? '选择本机智能体' : `切换到 ${selectedAgent.name}`} disabled={busy}
          ref={agentTriggerRef} aria-haspopup={mode === 'native' && onAgentChange ? 'dialog' : undefined} aria-controls={mode === 'native' && onAgentChange ? agentMenuId : undefined} aria-expanded={mode === 'native' && onAgentChange ? agentsOpen : undefined}
          onClick={() => { setOpen(false); if (mode !== 'native') { setAgentsOpen(false); onModeChange('native') } else if (onAgentChange) setAgentsOpen(!agentsOpen) }}>{selectedAgent.logo ? <img src={selectedAgent.logo} alt="" /> : <IconSparkles size={16} />}<span>{selectedAgent.name}</span></button>
      </div>
    </div> : null}
    {agentsOpen ? <div className="canvas-assistant__agent-menu" id={agentMenuId} role="dialog" aria-label="选择本机智能体">
      <div className="canvas-assistant__agent-menu-heading"><strong>本机智能体</strong><span>选择这次一起工作的助手</span></div>
      <div className="canvas-assistant__agent-grid">{nativeCanvasAgentChoices.map(choice => <button type="button" key={choice.id}
        className="canvas-assistant__agent-option" aria-label={choice.name + (choice.supported ? '' : '，待接入')} aria-pressed={choice.id === agent}
        disabled={!choice.supported || busy} onClick={() => { if (choice.supported) { onAgentChange?.(choice.id); setAgentsOpen(false); agentTriggerRef.current?.focus() } }}>
        <span className="canvas-assistant__agent-logo" data-agent={choice.id}>{choice.logo ? <img src={choice.logo} alt="" /> : <IconSparkles size={30} />}</span>
        <span className="canvas-assistant__agent-name">{choice.name}</span>
        {'source' in choice ? <small>{choice.source}</small> : choice.supported ? null : <small>待接入</small>}
        {choice.id === agent ? <IconCheck className="canvas-assistant__agent-check" size={13} aria-label="已选择" /> : null}
      </button>)}</div>
    </div> : null}
    {open ? <div className="canvas-assistant__history" role="dialog" aria-label="会话历史" onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
      <div className="canvas-assistant__history-heading"><strong>会话历史</strong><WorkbenchIconButton label="关闭历史" icon={<IconX size={14} />} onClick={() => setOpen(false)} /></div>
      {listConversations('generation').map(thread => <button key={thread.id} type="button" aria-current={currentId === thread.id ? 'true' : undefined}
        onClick={() => { switchConversation('generation', thread.id); onPreviewHistory(null); setOpen(false) }}>{threadDisplayTitle(thread) || '新对话'}</button>)}
      {mode === 'hermes' && listLegacyCanvasConversations().length ? <><p>以前的画布聊天 · 只读</p>{listLegacyCanvasConversations().map(thread => <button type="button" key={thread.roleId + ':' + thread.id}
        onClick={() => { onPreviewHistory(thread); setOpen(false) }}>{threadDisplayTitle(thread)}</button>)}</> : null}
    </div> : null}
  </header>
}
