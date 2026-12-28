import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import { ProjectRoleApis } from '../../src/workbench/settings/ProjectRoleApis'

const audit = { saved: null as unknown, loginChecks: 0, apiCalls: 0, failSave: false }
const settings = { roleId: 'director', soul: '导演', skills: [], wikiReadEnabled: false, apiMode: 'custom',
  customApiType: 'openai-compatible', customApiBaseUrl: 'https://relay.example/v1', customApiKey: '', customApiModel: 'cheap-model' }
Object.assign(window, { astraAudit: audit, oxlycDesktop: {
  nativeCanvas: { textCompatibility: async () => ({ enabled: true, warnings: [] }) },
  roleProfiles: {
    maintenance: async () => ({ ok: true, roles: [{ id: 'director', name: '导演', defaultsAvailable: true,
      apiMode: settings.apiMode, hasCustomApi: true, wikiReadEnabled: false, wikiHasContent: false }] }),
    // Exercise the fallback for clients that still expose full role settings.
    getSettings: async () => ({ ok: true, settings: { ...settings } }),
    saveSettings: async (_project: string, _role: string, value: unknown) => {
      if (audit.failSave) throw new Error('Codex 登录已失效，请重新登录后重试。')
      audit.saved = value
      return { ok: true, settings: { ...Object.assign(settings, value) } }
    },
    codexLogin: async () => { audit.loginChecks++; return { ok: true, accountType: 'chatgpt' } },
  },
  onboarding: { testConnection: async () => { audit.apiCalls++; return { ok: true } }, listModels: async () => { audit.apiCalls++; return { ok: true, models: [] } } },
} })
createRoot(document.getElementById('root')!).render(<MantineProvider><main style={{ maxWidth: 700, margin: '0 auto', padding: 24 }}><ProjectRoleApis defaultOpen /></main></MantineProvider>)
