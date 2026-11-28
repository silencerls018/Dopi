import { useState, type ReactNode } from 'react'
import { Button, Codicon, ConfirmDialog, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, host } from '@hermes/plugin-sdk'
import { $canonicalGroupBindings, canonicalGroupBindingFor, parseCanonicalGroupKey } from '@/plugins/hermes-bots/canonical-group-registry'
import { canonicalGroupRequest } from '@/plugins/hermes-bots/canonical-groups'
import { $groupChatWorkspace } from '@/plugins/hermes-bots/group-chat'
import { closeGroupChatMainTab, groupOpenOrigin } from '@/plugins/hermes-bots/group-panes'

/** Add the missing action entry to the upstream list. Discovery, room identity,
 * confirmation UI, cancellation and disbanding remain owned by Hermes. */
export function CanonicalGroupActions({ room, onDeleted, children }: {
  room: { key: string; name: string }; onDeleted: () => void; children: ReactNode
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    const route = parseCanonicalGroupKey(room.key)
    if (!route) throw new Error('群聊标识无效，请刷新列表后重试。')
    setBusy(true)
    try {
      await canonicalGroupRequest(route, 'groups.disband', { room_id: route.roomId, cancel_id: crypto.randomUUID() })
      const bindings = $canonicalGroupBindings.get()
      const sameRoom = (binding: typeof bindings[string] | undefined) => binding?.roomId === route.roomId
        && binding.profile === route.profile && binding.connectionId === route.connectionId
      const selected = $groupChatWorkspace.get()
      if (selected && sameRoom(canonicalGroupBindingFor(bindings, route, selected, groupOpenOrigin(selected)))) {
        closeGroupChatMainTab(selected)
      }
      closeGroupChatMainTab(room.key)
      $canonicalGroupBindings.set(Object.fromEntries(Object.entries(bindings).filter(([, binding]) => !sameRoom(binding))))
      onDeleted()
      host.notify({ kind: 'success', message: `已删除群聊“${room.name}”，BOT 和私聊保留。` })
    } finally { setBusy(false) }
  }
  return <>
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="flex min-w-0 items-center [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1" data-oxlyc-group-row={room.key}>
          {children}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button aria-label={`${room.name}：更多操作`} disabled={busy} size="icon-xs" variant="ghost"><Codicon name="ellipsis" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem disabled={busy} variant="destructive" onSelect={() => setConfirming(true)}>删除群聊</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent><ContextMenuItem disabled={busy} variant="destructive" onSelect={() => setConfirming(true)}>删除群聊</ContextMenuItem></ContextMenuContent>
    </ContextMenu>
    <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} onConfirm={remove} destructive
      title={`删除群聊“${room.name}”？`} confirmLabel="删除群聊" busyLabel="正在删除…" doneLabel="已删除"
      description="将先备份此群的文字记录和成员信息，再停止群内任务并解散群聊。此群将从列表移除，无法继续发消息；成员 BOT、各自私聊和其他群聊保留。" />
  </>
}
