import React from 'react'
import { createRoot } from 'react-dom/client'
import i18n from '../../src/i18n'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { PromptSyncButton } from '../../src/workbench/promptLibrary/PromptSyncButton'
import { useUserPrompts } from '../../src/workbench/promptLibrary/useUserPrompts'
import { recordAllClick } from '../../src/workbench/promptLibrary/promptSyncUnlock'
import type { PromptSyncProgress } from '../../electron/shared/promptSyncProgress'
import type { PromptQrAction, PromptSyncSetupAction } from '../../electron/shared/promptSyncSetup'

const listeners = new Set<(progress: PromptSyncProgress) => void>()
const fixture = { calls: 0, fail: false, hold: false, lastRemote: '', release: () => {}, locale: (value: string) => i18n.changeLanguage(value),
  changeRemote: (remote: string) => { savedRemote = remote }, currentRemote: () => savedRemote,
  progress: (value: PromptSyncProgress) => { for (const listener of listeners) listener(value) } }
let savedRemote = 'https://cnb.cool/oclyc/newoxlyc.git'
let gitInstalled = false
const accounts = new Map<string, { username: string; readOnly: boolean }>()
const prompts = [{ id: 'sample', title: '共享示例', prompt: '例子', origin: 'user', promptType: 'image' }]
Object.assign(window, { promptSyncFixture: fixture, oxlycDesktop: { promptLibrary: {
  userList: async () => ({ ok: true, prompts: [] }),
  syncTarget: async () => ({ ok: true, target: { remote: savedRemote, branch: 'prompt-library' } }),
  syncQr: async (action: PromptQrAction) => {
    if (action.kind === 'start') return { ok: true, state: 'waiting', url: 'https://cnb.cool/oauth2/device/verify?user_code=test-code' }
    if (action.kind === 'cancel') return { ok: true, state: 'cancelled' }
    accounts.set(action.remote, { username: 'cnb', readOnly: false })
    return { ok: true, state: 'complete' }
  },
  syncSetup: async (action: PromptSyncSetupAction) => {
    if (action.kind === 'install') gitInstalled = true
    if (action.kind === 'login') {
      if (!['test-valid', 'test-read-only'].includes(action.token)) return { ok: false, error: '令牌无效' }
      accounts.set(action.remote, { username: action.username, readOnly: action.token === 'test-read-only' })
    }
    if (action.kind === 'logout') accounts.delete(action.remote)
    return { ok: true, status: { gitInstalled, username: null, ...accounts.get(action.remote) } }
  },
  setSyncTarget: async (remote: string, expectedRemote: string) => {
    if (savedRemote !== remote && savedRemote !== expectedRemote) return { ok: false, error: '同步仓库已更改' }
    savedRemote = remote
    return { ok: true, target: { remote, branch: 'prompt-library' } }
  },
  onSyncProgress: (listener: (progress: PromptSyncProgress) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  sync: async (remote?: string) => {
    if (remote !== savedRemote) return { ok: false, error: '同步仓库已更改' }
    fixture.calls++
    fixture.lastRemote = remote ?? ''
    if (fixture.hold) await new Promise<void>(resolve => { fixture.release = resolve })
    return fixture.fail ? { ok: false, error: '模拟同步失败' } : { ok: true, prompts, added: fixture.calls === 1 ? 1 : 0, updated: 0, preserved: 0, pushed: 1, conflicts: 0, branch: 'prompt-library' }
  },
} } as unknown as DesktopBridge })
void i18n.changeLanguage('zh-CN')
function Fixture() {
  const user = useUserPrompts(true)
  const [unlocked, setUnlocked] = React.useState(false)
  const clicks = React.useRef<number[]>([])
  return <main style={{ maxWidth: 420, padding: 24 }}>
    <button onClick={() => { clicks.current = recordAllClick(clicks.current, Date.now()); if (clicks.current.length >= 6) setUnlocked(true) }}>全部</button>
    {unlocked ? <PromptSyncButton onSync={user.sync} disabled={user.loading} /> : null}
    <input aria-label="同步期间输入" />
    <div data-testid="count">{user.items.length}</div>{user.items.map(p => <p key={p.id}>{p.title}</p>)}</main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
