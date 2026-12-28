import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { IconHistory, IconMaximize, IconMinimize, IconX } from '@tabler/icons-react'
import { HermesBotWorkspace } from '../bots/HermesBotWorkspace'
import { RoleSwitcher } from '../ai/RoleSwitcher'
import { useAssistantRoleId } from '../ai/assistantRolePreference'
import { getConversationsRevision, listConversations, subscribeConversations, switchAssistantRole } from '../ai/conversationPersistence'
import { threadDisplayTitle } from '../ai/conversationThreads'
import { AssistantMessageView, UserMessageBubble } from '../ai/AssistantMessageView'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import type { ScriptScene } from './scriptOutline'
import type { PlanShot } from '../generationCanvas/agent/storyboardPlan'
import type { CreationBotInput } from '../../../electron/bots/creationBotInput'
import { isCreationProjectReady } from './creationBackgroundTurn'
import { profileNameForRole } from '../../../electron/shared/roleProfileName'
import { listAssistantRoles } from '../ai/assistantRoles'

export type CreationPanelProps = { useSelection?: boolean; onCollapse?: () => void; activeScene?: ScriptScene | null; activeShot?: PlanShot | null; currentPrompt?: { label: string; text: string } }

/** Same native BOT session and official composer as BOT mode; legacy records stay intact. */
export function CreationBotPanel({ onCollapse, useSelection, activeScene, activeShot, currentPrompt }: CreationPanelProps): React.JSX.Element {
  const { t } = useTranslation()
  const roleId = useAssistantRoleId('creation')
  const profile = profileNameForRole(roleId)
  const projectId = useProjectCanvasStore(s => s.projectId) || getDesktopActiveProjectId()
  const selectedText = useWorkbenchStore(s => useSelection ? s.creationSelectionText : '')
  const [scope, setScope] = React.useState('auto')
  const currentLabel = currentPrompt?.label || (activeShot ? t('creationAi.studio.shot', { index: activeShot.index }) :
    activeScene ? activeScene.title : t('creationAi.studio.full'))
  const hasLocal = Boolean(currentPrompt || activeShot || activeScene)
  const currentScope = (scope === 'selection' && !selectedText) || (scope === 'auto' && !hasLocal) ? 'none' : scope
  React.useEffect(() => { setScope('auto') }, [activeScene?.id, activeShot?.index, currentPrompt?.label, projectId])
  const [expanded, setExpanded] = React.useState(false)
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [selected, setSelected] = React.useState('')
  const [reference, setReference] = React.useState<{ projectId: string; roleId: string; text: string } | null>(null)
  React.useSyncExternalStore(subscribeConversations, getConversationsRevision)
  const threads = listConversations('creation').filter(thread => thread.messages.length)
  const thread = threads.find(item => item.id === selected) || threads[0]
  const readInput = (): CreationBotInput => {
    if (!isCreationProjectReady(projectId)) throw new Error('项目仍在加载，消息尚未发送，请稍后重试。')
    const state = useWorkbenchStore.getState()
    const full = currentScope === 'full' || (currentScope === 'auto' && activeScene && !activeShot && !currentPrompt)
      ? extractWorkbenchDocumentText(state.workbenchDocument) : ''
    const context = currentScope === 'selection' ? { label: t('creationAi.studio.excerpt'), text: selectedText }
      : currentScope === 'none' ? { label: t('creationAi.studio.none'), text: '' }
      : currentScope === 'full' ? { label: t('creationAi.studio.full'), text: full }
      : { label: currentLabel, text: currentPrompt ? currentPrompt.text : activeShot ? `镜头 ${activeShot.index}\n提示词：${activeShot.prompt}\n时长：${activeShot.durationSec}秒`
      : activeScene ? full.replace(/\r\n?/g, '\n').split('\n').slice(activeScene.startLine, activeScene.endLine + 1).join('\n') : full }
    return { ...context,
      ...(reference?.projectId === projectId && reference.roleId === roleId ? { history: reference.text } : {}) }
  }
  const onProfileChange = (next: string) => {
    const role = listAssistantRoles().find(item => profileNameForRole(item.id) === next)
    if (role && profile !== next) switchAssistantRole('creation', role.id)
  }
  const panel = <aside className={`workbench-creation-ai flex min-h-0 min-w-0 flex-col ${expanded ? 'fixed inset-x-[3vw] top-[5vh] z-[200] mx-auto h-[90vh] w-[min(960px,94vw)] rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg' : 'relative h-full'}`} aria-label={uiText('aiCreationArea')}>
    <header className="workbench-creation-ai__header flex h-11 shrink-0 items-center gap-2 px-3">
      <RoleSwitcher area="creation" onBeforeChange={() => { setHistoryOpen(false); setReference(null) }} />
      <div className="ml-auto flex items-center gap-2">
        <button type="button" title={uiText('previousCreationChats')} aria-label={uiText('previousCreationChats')} aria-expanded={historyOpen} onClick={() => setHistoryOpen(value => !value)}><IconHistory size={16} /></button>
        <button type="button" aria-label={expanded ? uiText('shrinkConversation') : uiText('expandConversation')} onClick={() => setExpanded(value => !value)}>{expanded ? <IconMinimize size={16} /> : <IconMaximize size={16} />}</button>
        {onCollapse && <button type="button" aria-label={uiText('collapseAiCreationPanel')} onClick={onCollapse}><IconX size={16} /></button>}
      </div>
    </header>
    <label className="creation-context">
      <span>{t('creationAi.studio.source')}</span>
      <select value={currentScope} onChange={event => setScope(event.target.value)} title={currentScope === 'selection' ? selectedText : undefined}>
        {hasLocal && <option value="auto">{currentLabel}</option>}
        {selectedText && <option value="selection">{t('creationAi.studio.excerpt')} · {selectedText.slice(0, 26)}</option>}
        <option value="full">{t('creationAi.studio.full')}</option>
        <option value="none">{t('creationAi.studio.none')}</option>
      </select>
    </label>
    {reference?.projectId === projectId && reference.roleId === roleId && <div className="flex items-center gap-2 border-b border-workbench-border px-3 py-2 text-caption">{uiText('theSelectedDiscussionWillBeAttachedToYour')}<button className="ml-auto" onClick={() => setReference(null)}>{uiText('removeReference')}</button></div>}
    {/* Keep the native composer mounted while viewing history: drafts, attachments and queues belong to it. */}
    <div className="relative min-h-0 flex-1">
      <HermesBotWorkspace projectId={projectId} creation={{ profile, readInput, onProfileChange, onSubmitted: () => setReference(current => current === reference ? null : current) }} />
      {historyOpen && <div className="absolute inset-0 z-10 flex min-h-0 flex-col bg-workbench-bg" data-creation-history>
        <div className="flex shrink-0 items-center gap-2 border-b border-workbench-border p-3">
          <select aria-label={uiText('selectAPreviousCreationSession')} className="min-w-0 flex-1 bg-transparent" value={thread?.id || ''} onChange={event => setSelected(event.target.value)}>
            {threads.map(item => <option key={item.id} value={item.id}>{threadDisplayTitle(item)}</option>)}
          </select>
          {thread && <button className="shrink-0 text-caption" onClick={() => {
            setReference({ projectId, roleId, text: thread.messages.map(message => `${message.role === 'user' ? '用户' : '助手'}：${message.content}`).join('\n\n') })
            setHistoryOpen(false)
          }}>{uiText('referenceThisDiscussion')}</button>}
          <button aria-label={uiText('returnToBotChat')} onClick={() => setHistoryOpen(false)}><IconX size={16} /></button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-3">
          {thread ? thread.messages.map(message => message.role === 'user'
            ? <UserMessageBubble key={message.id} content={message.content} attachments={message.attachments} />
            : <AssistantMessageView key={message.id} content={message.content} attachments={message.attachments} />)
            : <p className="text-caption text-workbench-muted">{uiText('thisProjectHasNoPreviousCreationChatsCurrent')}</p>}
        </div>
      </div>}
    </div>
  </aside>
  return panel
}
