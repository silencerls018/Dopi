import React from 'react'
import { createRoot } from 'react-dom/client'
import { LibtvCard } from '../../src/ui/onboarding/LibtvCard'
import { LibtvMcpCard } from '../../src/ui/onboarding/LibtvMcpCard'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { LibtvMcpStatus } from '../../src/desktop/libtvMcpBridgeTypes'
import { setAppLocale } from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'

let state: LibtvMcpStatus = { authorized: false, enabled: false, connected: false, pending: false, toolCount: 0, message: '' }
const fixture = { cliLogouts: 0, cliLogins: 0, statusChecks: 0, waitForCancel: false, locale: setAppLocale }
let cancel: (() => void) | undefined
Object.assign(window, { libtvFixture: fixture, oxlycDesktop: {
  libtv: {
    syncModels: async () => ({ ok: true, message: '' }),
    loginStart: async () => { fixture.cliLogins++; return { ok: true, message: '' } },
    logout: async () => { fixture.cliLogouts++ },
  },
  libtvMcp: {
    status: async () => { fixture.statusChecks++; return { ...state } },
    loginStart: async () => {
      if (fixture.waitForCancel) return new Promise(resolve => {
        state.pending = true
        cancel = () => { state.pending = false; resolve({ ok: false, message: '授权已取消' }) }
      })
      state = { ...state, authorized: true, enabled: true, connected: true, toolCount: 2 }
      return { ok: true, message: '' }
    },
    cancelLogin: async () => { cancel?.() },
    setEnabled: async (enabled: boolean) => { state = { ...state, enabled, connected: enabled } },
    logout: async () => { state = { ...state, enabled: false, authorized: false, connected: false } },
  },
} as unknown as DesktopBridge })
createRoot(document.getElementById('root')!).render(<main style={{ maxWidth: 680, margin: '30px auto', display: 'grid', gap: 12 }}>
  <LibtvCard status={{ installed: true, loggedIn: true, needsUpdate: false, account: 'CLI fixture', version: '1.1.3' }} onChanged={() => undefined} />
  <LibtvMcpCard />
</main>)
