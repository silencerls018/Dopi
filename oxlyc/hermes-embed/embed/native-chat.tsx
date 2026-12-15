import { useEffect, useRef } from 'react'
import { readBotClipboardImage, pickBotFolders } from './parent-bridge'
import { formatRefValue } from '@/components/assistant-ui/directive-text'
import { useStore } from '@nanostores/react'
import { ChatView } from '@/app/chat'
import { BotModelControls } from './bot-model-controls'
import { SessionViewProvider } from '@/app/chat/session-view'
import { ComposerScopeProvider, ComposerSurfaceProvider } from '@/app/chat/composer/scope'
import { requestComposerInsert } from '@/app/chat/composer/focus'
import { notifyError } from '@/store/notifications'
import { AgentReplyContext } from './agent-reply-context'
import { useRoster } from '@/plugins/hermes-bots/data'
import { displayName } from '@/plugins/hermes-bots/labels'
import { ProviderActivityBar } from './provider-activity'
import type { NativeChatSession } from './native-chat-session'

export function NativeDirectChat({ chat, openProfile }: { chat: NativeChatSession; openProfile?: (profile: string) => void }) {
  const { data } = useRoster()
  const bot = data?.profiles?.find(row => row.name === chat.profile && row.connectionId === 'local')
  const botTitle = bot ? displayName(bot) : chat.profile
  const error = useStore(chat.$error)
  const agentReplies = useStore(chat.$agentReplies)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) void chat.refresh() }, 10_000)
    return () => clearInterval(timer)
  }, [chat])
  const attachFiles = async (files: File[]) => {
    try { for (const file of files) await chat.attach(file); return true }
    catch (error) { notifyError(error, '附件上传失败'); return false }
  }
  const insert = (text: string) => requestComposerInsert(text, { mode: 'inline', target: `tile:${chat.stored}` })
  const pickFiles = (images = false) => { if (input.current) { input.current.accept = images ? 'image/*' : ''; input.current.click() } }
  const pickFolders = async () => {
    try {
      for (const path of await pickBotFolders()) chat.attachments.add({ id: `folder:${path}`, kind: 'folder',
        label: path.split(/[\\/]/).filter(Boolean).at(-1) || path, path, refText: `@folder:${formatRefValue(path)}` })
    } catch (error) { notifyError(error, '添加文件夹失败') }
  }
  const unsupportedEdit = async () => { notifyError(new Error('请在当前对话中发送修订要求。'), '此入口暂不重写历史消息') }
  return <BotModelControls chat={chat}>{({ menu, reasoningMenu, status, request }) => <div className="flex h-full min-h-0 flex-col" data-oxlyc-native-chat>
    <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
      <span className="min-w-0 truncate" data-oxlyc-bot-title title={botTitle}>{botTitle}</span>
      {status}<div className="ml-auto shrink-0">{menu}</div>
    </div>
    {error ? <div role="status" className="border-b px-4 py-2 text-sm">{error}<button type="button" className="ml-3 underline" onClick={() => void chat.refresh()}>重新读取会话</button></div> : null}
    <ProviderActivityBar chat={chat} />
    <input ref={input} type="file" multiple hidden onChange={event => { void attachFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
    <div className="min-h-0 flex-1">
      <AgentReplyContext.Provider value={{ messages: agentReplies, openProfile }}><SessionViewProvider value={chat.view}><ComposerScopeProvider value={{ attachments: chat.attachments, $messages: chat.view.$messages, $awaitingInput: chat.$awaitingInput, target: `tile:${chat.stored}` }}><ComposerSurfaceProvider value={`oxlyc:${chat.profile}:${chat.stored}`}>
        <ChatView gateway={chat.gateway} modelOptionsProfile={chat.profile} requestModelOptionsForOwner={request} reasoningMenuContent={reasoningMenu}
          onToggleSelectedPin={() => {}} onDeleteSelectedSession={() => {}} onCancel={chat.cancel} onAddContextRef={insert} onAddUrl={insert}
          onAttachImageBlob={blob => attachFiles([new File([blob], 'image.png', { type: blob.type || 'image/png' })])}
          onAttachDroppedItems={items => attachFiles(items.map(item => item.file).filter((file): file is File => Boolean(file)))}
          onPasteClipboardImage={async options => { try { const file = await readBotClipboardImage(); if (!file) { if (!options?.silent) notifyError(new Error('剪贴板中没有图片'), '粘贴图片'); return false } await chat.attach(file); return true } catch (error) { if (!options?.silent) notifyError(error, '读取剪贴板失败'); return false } }}
          onPickFiles={() => pickFiles()} onPickFolders={() => void pickFolders()} onPickImages={() => pickFiles(true)}
          onRemoveAttachment={id => { chat.attachments.remove(id) }} onSteer={chat.steer}
          onSubmit={chat.submit} onThreadMessagesChange={() => {}} onEdit={unsupportedEdit} onReload={unsupportedEdit} onRetryResume={() => void chat.refresh()} />
      </ComposerSurfaceProvider></ComposerScopeProvider></SessionViewProvider></AgentReplyContext.Provider>
    </div>
  </div>}</BotModelControls>
}
