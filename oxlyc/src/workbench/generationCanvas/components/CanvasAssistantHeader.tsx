import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { activityText } from '../agent/canvasActivityText'
import { getDesktopBridge } from '../../../desktop/bridge'
import React from 'react'
import { IconCheck, IconChevronUp, IconGripVertical, IconHistory, IconPlus, IconSparkles, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycLogoMark, WorkbenchIconButton } from '../../../design'
import hermesLogo from '../../../assets/account-login/hermes.png'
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
}): React.JSX.Element {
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
  const selectedName = activityText(selectedAgent.name)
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
      <strong className="canvas-assistant__panel-title">{mode === 'native' ? t('generationCommon.workspace.canvasAssistant') : t('generationCommon.workspace.dopiCanvasAssistant')}</strong>
      <strong className="canvas-assistant__bottom-only">{t('generationCommon.workspace.canvasAssistant')}</strong>
      {mode === 'native' && <span className="canvas-assistant__current-agent">
        {selectedAgent.logo ? <img src={selectedAgent.logo} alt="" /> : <IconSparkles size={16} />}{selectedName}
      </span>}
    </div>
    <div className="canvas-assistant__actions">
      {connectionSettings}
      <WorkbenchIconButton label={chatText('新对话', 'New chat')} disabled={disabled || doubao && (!doubaoAccount || !!doubaoAccountSwitching)} icon={<IconPlus size={16} />} onClick={() => { setOpen(false); setAgentsOpen(false); onPreviewHistory(null); onNewConversation() }} />
      <WorkbenchIconButton label={chatText('会话历史', 'Chat history')} disabled={disabled} icon={<IconHistory size={16} />} onClick={() => { setOpen(!open); setAgentsOpen(false) }} aria-expanded={open} />
      <WorkbenchIconButton label={chatText('收起助手', 'Collapse assistant')} icon={<IconX size={16} />} onClick={onCollapse} />
    </div>
    {onModeChange ? <div className="canvas-assistant__mode-switch" role="group" aria-label={t('generationCommon.workspace.assistantMode')}>
      {(mode === 'direct' || getDesktopBridge()?.nativeCanvas?.directApi) &&
        <button className="canvas-assistant__hermes-mode" type="button" aria-label="Dopi API" title={chatText('直接使用已配置的文本 API，无需启动 Hermes', 'Use your configured text API directly without starting Hermes')}
          aria-pressed={mode === 'direct'} disabled={disabled} onClick={() => { setAgentsOpen(false); onModeChange('direct') }}>
          <OxlycLogoMark className="canvas-assistant__bottom-only" size={16} />Dopi API
        </button>}
      <button className="canvas-assistant__hermes-mode" type="button" aria-label={t('generationCommon.workspace.hermesMode')}
        title={t('generationCommon.workspace.hermesModeHint')} aria-pressed={mode === 'hermes'}
        disabled={disabled} onClick={() => { setAgentsOpen(false); onModeChange('hermes') }}>
        <img className="canvas-assistant__bottom-only" src={hermesLogo} alt="" width={16} height={16} draggable={false} />Hermes
      </button>
      <div className="canvas-assistant__native-mode" data-selected={mode === 'native'}>
        <button type="button" className="canvas-assistant__native-mode-main" aria-label={onAgentChange ? chatText('选择本机智能体', 'Choose a local agent') : chatText('本机智能体模式', 'Local agent mode')} aria-pressed={mode === 'native'} title={mode === 'native' && onAgentChange ? chatText('选择本机智能体', 'Choose a local agent') : chatText('切换到 {1}', 'Switch to {1}', selectedName)} disabled={disabled}
          ref={agentTriggerRef} aria-haspopup={mode === 'native' && onAgentChange ? 'dialog' : undefined} aria-controls={mode === 'native' && onAgentChange ? agentMenuId : undefined} aria-expanded={mode === 'native' && onAgentChange ? agentsOpen : undefined}
          onClick={() => { setOpen(false); if (mode !== 'native') { setAgentsOpen(false); onModeChange('native') } else if (onAgentChange) setAgentsOpen(!agentsOpen) }}>
          {selectedAgent.logo ? <img src={selectedAgent.logo} alt="" /> : <IconSparkles size={16} />}
          <span>{selectedName}</span>
          {onAgentChange && <IconChevronUp className="canvas-assistant__bottom-only" size={13} aria-hidden="true" />}
        </button>
      </div>
    </div> : null}
    {agentsOpen ? <div className="canvas-assistant__agent-menu" ref={agentMenuRef} id={agentMenuId} role="dialog" aria-label={chatText('选择本机智能体', 'Choose a local agent')}>
      <div className="canvas-assistant__agent-menu-heading"><strong>{t('settings.connections.canvasAgents.account.agents')}</strong>
        <WorkbenchIconButton label={t('settings.connections.canvasAgents.account.closePicker')} icon={<IconX size={16} />} onClick={() => { setAgentsOpen(false); agentTriggerRef.current?.focus() }} />
      </div>
      <div className="canvas-assistant__agent-grid">{canvasChatAgents.map(choice => <button type="button" key={choice.id}
        className="canvas-assistant__agent-option" aria-label={activityText(choice.name) + (choice.supported ? '' : chatText('，', ', ') + platformNote)} aria-pressed={choice.id === agent}
        disabled={!choice.supported || disabled} onClick={() => { if (choice.supported) { onAgentChange?.(choice.id); setAgentsOpen(false); agentTriggerRef.current?.focus() } }}>
        <span className="canvas-assistant__agent-logo" data-agent={choice.id}>{choice.logo ? <img src={choice.logo} alt="" /> : <IconSparkles size={30} />}</span>
        <span className="canvas-assistant__agent-name">{activityText(choice.name)}</span>
        {'source' in choice ? <small>{activityText(choice.source)}</small> : choice.supported ? null : <small>{platformNote}</small>}
        {choice.id === agent ? <IconCheck className="canvas-assistant__agent-check" size={13} aria-label={chatText('已选择', 'Selected')} /> : null}
      </button>)}</div>
      {accountActions}
    </div> : null}
    {open ? <div className="canvas-assistant__history" role="dialog" aria-label={chatText('会话历史', 'Chat history')} onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
      <div className="canvas-assistant__history-heading"><strong>{chatText('会话历史', 'Chat history')}</strong><WorkbenchIconButton label={chatText('关闭历史', 'Close history')} icon={<IconX size={14} />} onClick={() => setOpen(false)} /></div>
      {listConversations('generation').map(thread => {
        const running = !!getCanvasAssistantConnection(projectId, roleId, thread.id, turnState).turn
        const readOnly = doubao && (!doubaoAccount || thread.doubaoAccountKey !== doubaoAccount)
        return <button key={thread.id} type="button" disabled={!!doubaoAccountSwitching} aria-current={currentId === thread.id ? 'true' : undefined}
          aria-description={readOnly ? chatText('只读', 'Read only') : running ? chatText('正在运行', 'Running') : undefined}
          onClick={() => {
            if (readOnly) onPreviewHistory(thread)
            else { switchConversation('generation', thread.id); onPreviewHistory(null) }
            setOpen(false)
          }}>
          {running && <small aria-hidden="true">{chatText('运行中 · ', 'Running · ')}</small>}{threadDisplayTitle(thread)}{readOnly && <small aria-hidden="true">{chatText(' · 只读', ' · Read only')}</small>}</button>
      })}
      {mode === 'hermes' && listLegacyCanvasConversations().length ? <><p>{chatText('以前的画布聊天 · 只读', 'Earlier canvas chats · Read only')}</p>{listLegacyCanvasConversations().map(thread => <button type="button" key={thread.roleId + ':' + thread.id}
        onClick={() => { onPreviewHistory(thread); setOpen(false) }}>{threadDisplayTitle(thread)}</button>)}</> : null}
    </div> : null}
  </header>
}
