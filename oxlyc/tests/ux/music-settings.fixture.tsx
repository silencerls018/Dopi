import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import { MusicSettingsSection } from '../../src/workbench/music/MusicSettingsSection'
import type { MusicSettingsUpdate, MusicSettingsView } from '../../electron/music/musicContract'

let view: MusicSettingsView = {
  settings: { analysisApiMode: 'general', analysisApiType: 'openai-compatible', analysisBaseUrl: '', analysisModel: '', musicModel: 'music_v2' },
  generalApi: { model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' },
  hasAnalysisApiKey: false, hasElevenLabsApiKey: true, hasFreesoundApiKey: false, legacyExternalCredentials: false,
  catalogConnected: true,
}
const saves: MusicSettingsUpdate[] = []
const audit = { saves, failSave: false, refreshes: 0, clones: [] as { name: string; samples: { name: string; bytes: ArrayBuffer }[] }[] }
for (const element of [document.documentElement, document.body, document.getElementById('root')!]) {
  element.style.height = 'auto'
  element.style.overflow = 'visible'
}
Object.assign(window, {
  musicSettingsAudit: audit,
  oxlycDesktop: { music: {
    getSettings: async () => structuredClone(view),
    refreshModels: async () => {
      audit.refreshes++
      view.musicModels = [{ value: 'music_v2', label: 'music_v2' }, { value: 'music_v4', label: 'music_v4' }]
      return { ok: true, updated: 2, voices: 3, unsupported: [], message: '已刷新 2 个模型、3 个音色。' }
    },
    createVoice: async (input: { name: string; samples: { name: string; bytes: ArrayBuffer }[] }) => {
      audit.clones.push(input)
      return { voiceId: 'fixture-voice', requiresVerification: true, message: '音色已创建，需要先到 ElevenLabs 官网完成声音验证。' }
    },
    setSettings: async (input: MusicSettingsUpdate) => {
      saves.push(structuredClone(input))
      if (audit.failSave) throw new Error('保存失败，请重试。')
      const { analysisApiKey, elevenLabsApiKey, freesoundApiKey, ...settings } = input
      view = { ...view, settings,
        hasAnalysisApiKey: analysisApiKey === undefined ? view.hasAnalysisApiKey : Boolean(analysisApiKey),
        hasElevenLabsApiKey: elevenLabsApiKey === undefined ? view.hasElevenLabsApiKey : Boolean(elevenLabsApiKey),
        hasFreesoundApiKey: freesoundApiKey === undefined ? view.hasFreesoundApiKey : Boolean(freesoundApiKey),
      }
      return structuredClone(view)
    },
  } },
})
function App() {
  const [revision, setRevision] = React.useState(0)
  return <MantineProvider><main className="bg-oxlyc-paper text-oxlyc-ink" style={{ width: '100%', maxWidth: 760, margin: '0 auto', padding: 24 }}>
    <button onClick={() => setRevision((value) => value + 1)}>重新打开设置</button>
    <MusicSettingsSection key={revision} />
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
