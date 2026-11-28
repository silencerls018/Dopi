// Real settings components with an in-memory IPC boundary: no files, API calls, or user data.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { zhSettings } from '../../src/i18n/locales/settings'
import { GeneralTextApiSettings } from '../../src/workbench/settings/TextApiSettings'
import { RoleManagementSection } from '../../src/workbench/settings/RoleManagementSection'

await i18n.use(initReactI18next).init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: { settings: zhSettings } } } })
const choices = ['A', 'B', 'C'].map(name => ({ vendorKey: name, modelKey: 'text', label: `平台 ${name} · 文本模型`, available: true }))
let selected = { vendorKey: 'A', modelKey: 'text' }
const blank = { soul: '', skills: [], wikiReadEnabled: false, apiMode: 'general', customApiBaseUrl: 'https://manual.example/v1', customApiKey: 'fake-manual', customApiModel: 'manual-model', customApiType: 'openai-compatible' }
const roles: Record<string, Record<string, unknown>> = { director: { ...blank }, gaffer: { ...blank } }
const testWindow = window as unknown as { oxlycDesktop: unknown; testApiState: unknown }
testWindow.testApiState = { roles, choices }
testWindow.oxlycDesktop = {
  roleProfiles: {
    migrateTextApis: async () => ({ ok: true }),
    textApis: async () => ({ choices, selected, effective: choices.some(item => item.vendorKey === selected.vendorKey && item.available) ? selected : null }),
    setDefaultTextApi: async (ref: typeof selected) => { selected = ref; return { choices, selected, effective: selected } },
    list: async () => ({ ok: true, roles: [{ id: 'director', name: '导演' }, { id: 'gaffer', name: '灯光师' }] }),
    nativeSkills: async () => ({ ok: true, groups: [], total: 0 }),
    getSettings: async (_project: string, roleId: string) => ({ ok: true, settings: { ...roles[roleId], roleId } }),
    saveSettings: async (_project: string, roleId: string, patch: Record<string, unknown>) => {
      roles[roleId] = { ...patch }; return { ok: true, settings: roles[roleId] }
    },
  },
}
createRoot(document.getElementById('root')!).render(<MantineProvider>
  <main style={{ width: 760, margin: '24px auto', padding: 20 }}>
    <GeneralTextApiSettings />
    <RoleManagementSection />
  </main>
</MantineProvider>)
