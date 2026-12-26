import { getDesktopBridge } from '../../../desktop/bridge'
import React from 'react'
import { IconCheck, IconGripVertical, IconHistory, IconPlus, IconSparkles, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { WorkbenchIconButton } from '../../../design'
import { getActiveConversationId, getConversationsRevision, listConversations, listLegacyCanvasConversations, subscribeConversations, switchConversation } from '../../ai/conversationPersistence'
import { threadDisplayTitle, type ConversationThread } from '../../ai/conversationThreads'
import type { CanvasAssistantRuntimeMode } from '../agent/canvasAssistantPreferences'
import { canvasChatAgents } from '../agent/nativeCanvasAgents'
import type { NativeCanvasAgent } from '../agent/nativeCanvasClient'
import { getCanvasAssistantConnection, useCanvasAssistantTurn } from '../agent/canvasAssistantTurn'

export function CanvasAssistantHeader({ disabled, projectId, roleId, onNewConversation, onCollapse, onPreviewHistory, mode = 'hermes', onModeChange, agent = 'codex', onAgentChange, connectionSettings, accountActions, doubaoAccount, doubaoAccountSwitching, portrait }: {
  disabled: boolean; projectId: string; roleId: string; onNewConversation: () => void; onCollapse: () => void
  onPreviewHistory: (thread: ConversationThread | null) => void
  mode?: CanvasAssistantRuntimeMode; onModeChange?: (mode: CanvasAssistantRuntimeMode) => void
  agent?: NativeCanvasAgent; onAgentChange?: (agent: NativeCanvasAgent) => void
  connectionSettings?: React.ReactNode
  accountActions?: React.ReactNode
  portrait?: React.ReactNode
  doubaoAccount?: string; doubaoAccountSwitching?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const platformNote = t('settings.connections.canvasAgents.windowsOnly')
  const [open, setOpen] = React.useState(false)
  const [agentsOpen, setAgentsOpen] = React.useState(false)
  const headerRef = React.useRef<HTMLElement>(null)
  const agentTriggerRef = React.useRef<HTMLButtonElement>(null)
  const agentMenuRef = React.useRef<HTMLDivElement>(null)
  const agentMenuId = React.useId()
  const turnState = useCanvasAssistantTurn()
  const selectedAgent = canvasChatAgents.find(choice => choice.id === agent)!
  React.useEffect(() => { setOpen(false); setAgentsOpen(false) }, [disabled, mode, agent])
  React.useEffect(() => {
    if (!agentsOpen && !open) return
    const dismiss = (event: Event) => {
      const node = event.target as Node
      if (!agentMenuRef.current?.contains(node) && !agentTriggerRef.current?.contains(node)) setAgentsOpen(false)
      if (!headerRef.current?.contains(node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [agentsOpen, open])
  React.useSyncExternalStore(subscribeConversations, getConversationsRevision, getConversationsRevision)
  const currentId = getActiveConversationId('generation')
  const doubao = mode === 'native' && agent === 'doubao'
  return <header className="canvas-assistant__header" ref={headerRef} onKeyDown={event => {
    if (event.key === 'Escape' && agentsOpen) { setAgentsOpen(false); agentTriggerRef.current?.focus() }
  }}>
    <div className="canvas-assistant__identity" data-assistant-grip="" tabIndex={0} role="group"
      aria-label={t('generationCommon.workspace.moveAssistant')} title={t('generationCommon.workspace.moveAssistant')}>
      <IconGripVertical size={15} aria-hidden="true" />
      {portrait}
      <strong>{mode === 'native' ? t('generationCommon.workspace.canvasAssistant') : t('generationCommon.workspace.dopiCanvasAssistant')}</strong>
      {mode === 'native' && <span className="canvas-assistant__current-agent">
        {selectedAgent.logo ? <img src={selectedAgent.logo} alt="" /> : <IconSparkles size={16} />}{selectedAgent.name}
      </span>}
    </div>
    <div className="canvas-assistant__actions">
      {connectionSettings}
      <WorkbenchIconButton label="新对话" disabled={disabled || doubao && (!doubaoAccount || !!doubaoAccountSwitching)} icon={<IconPlus size={16} />} onClick={() => { setOpen(false); setAgentsOpen(false); onPreviewHistory(null); onNewConversation() }} />
      <WorkbenchIconButton label="会话历史" disabled={disabled} icon={<IconHistory size={16} />} onClick={() => { setOpen(!open); setAgentsOpen(false) }} aria-expanded={open} />
      <WorkbenchIconButton label="收起助手" icon={<IconX size={16} />} onClick={onCollapse} />
    </div>
    {onModeChange ? <div className="canvas-assistant__mode-switch" role="group" aria-label={t('generationCommon.workspace.assistantMode')}>
      {(mode === 'direct' || getDesktopBridge()?.nativeCanvas?.directApi) &&
        <button className="canvas-assistant__hermes-mode" type="button" aria-label="Dopi API" title="直接使用已配置的文本 API，无需启动 Hermes"
          aria-pressed={mode === 'direct'} disabled={disabled} onClick={() => { setAgentsOpen(false); onModeChange('direct') }}>Dopi API</button>}
      <button className="canvas-assistant__hermes-mode" type="button" aria-label={t('generationCommon.workspace.hermesMode')}
        title={t('generationCommon.workspace.hermesModeHint')} aria-pressed={mode === 'hermes'}
        disabled={disabled} onClick={() => { setAgentsOpen(false); onModeChange('hermes') }}>Hermes</button>
      <div className="canvas-assistant__native-mode" data-selected={mode === 'native'}>
        <button type="button" className="canvas-assistant__native-mode-main" aria-label={onAgentChange ? '选择本机智能体' : '本机智能体模式'} aria-pressed={mode === 'native'} title={mode === 'native' && onAgentChange ? '选择本机智能体' : `切换到 ${selectedAgent.name}`} disabled={disabled}
          ref={agentTriggerRef} aria-haspopup={mode === 'native' && onAgentChange ? 'dialog' : undefined} aria-controls={mode === 'native' && onAgentChange ? agentMenuId : undefined} aria-expanded={mode === 'native' && onAgentChange ? agentsOpen : undefined}
          onClick={() => { setOpen(false); if (mode !== 'native') { setAgentsOpen(false); onModeChange('native') } else if (onAgentChange) setAgentsOpen(!agentsOpen) }}>{selectedAgent.logo ? <img src={selectedAgent.logo} alt="" /> : <IconSparkles size={16} />}<span>{selectedAgent.name}</span></button>
      </div>
    </div> : null}
    {agentsOpen ? <div className="canvas-assistant__agent-menu" ref={agentMenuRef} id={agentMenuId} role="dialog" aria-label="选择本机智能体">
      <div className="canvas-assistant__agent-menu-heading"><strong>{t('settings.connections.canvasAgents.account.agents')}</strong>
        <WorkbenchIconButton label={t('settings.connections.canvasAgents.account.closePicker')} icon={<IconX size={16} />} onClick={() => { setAgentsOpen(false); agentTriggerRef.current?.focus() }} />
      </div>
      <div className="canvas-assistant__agent-grid">{canvasChatAgents.map(choice => <button type="button" key={choice.id}
        className="canvas-assistant__agent-option" aria-label={choice.name + (choice.supported ? '' : '，' + platformNote)} aria-pressed={choice.id === agent}
        disabled={!choice.supported || disabled} onClick={() => { if (choice.supported) { onAgentChange?.(choice.id); setAgentsOpen(false); agentTriggerRef.current?.focus() } }}>
        <span className="canvas-assistant__agent-logo" data-agent={choice.id}>{choice.logo ? <img src={choice.logo} alt="" /> : <IconSparkles size={30} />}</span>
        <span className="canvas-assistant__agent-name">{choice.name}</span>
        {'source' in choice ? <small>{choice.source}</small> : choice.supported ? null : <small>{platformNote}</small>}
        {choice.id === agent ? <IconCheck className="canvas-assistant__agent-check" size={13} aria-label="已选择" /> : null}
      </button>)}</div>
      {accountActions}
    </div> : null}
    {open ? <div className="canvas-assistant__history" role="dialog" aria-label="会话历史" onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
      <div className="canvas-assistant__history-heading"><strong>会话历史</strong><WorkbenchIconButton label="关闭历史" icon={<IconX size={14} />} onClick={() => setOpen(false)} /></div>
      {listConversations('generation').map(thread => {
        const running = !!getCanvasAssistantConnection(projectId, roleId, thread.id, turnState).turn
        const readOnly = doubao && (!doubaoAccount || thread.doubaoAccountKey !== doubaoAccount)
        return <button key={thread.id} type="button" disabled={!!doubaoAccountSwitching} aria-current={currentId === thread.id ? 'true' : undefined}
          aria-description={readOnly ? '只读' : running ? '正在运行' : undefined}
          onClick={() => {
            if (readOnly) onPreviewHistory(thread)
            else { switchConversation('generation', thread.id); onPreviewHistory(null) }
            setOpen(false)
          }}>
          {running && <small aria-hidden="true">运行中 · </small>}{threadDisplayTitle(thread)}{readOnly && <small aria-hidden="true"> · 只读</small>}</button>
      })}
      {mode === 'hermes' && listLegacyCanvasConversations().length ? <><p>以前的画布聊天 · 只读</p>{listLegacyCanvasConversations().map(thread => <button type="button" key={thread.roleId + ':' + thread.id}
        onClick={() => { onPreviewHistory(thread); setOpen(false) }}>{threadDisplayTitle(thread)}</button>)}</> : null}
    </div> : null}
  </header>
}
