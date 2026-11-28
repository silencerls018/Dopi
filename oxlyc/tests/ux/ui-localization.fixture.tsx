import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import { setAppLocale } from '../../src/i18n'
import { MusicSettingsSection } from '../../src/workbench/music/MusicSettingsSection'
import { DepthVideoParameterPanel } from '../../src/workbench/generationCanvas/nodes/DepthVideoParameterPanel'
import { ORB_MEDIA_FILTERS } from '../../src/workbench/generationCanvas/components/orbNavigation/orbGalleryModel'
import type { MusicSettingsUpdate, MusicSettingsView } from '../../electron/music/musicContract'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

const saves: MusicSettingsUpdate[] = []
const view: MusicSettingsView = {
  settings: { analysisApiMode: 'general', analysisApiType: 'openai-compatible', analysisBaseUrl: '', analysisModel: '', musicModel: 'music_v2' },
  generalApi: { model: 'fixture-model', baseUrl: 'https://example.invalid/v1' },
  hasAnalysisApiKey: false, hasElevenLabsApiKey: true, hasFreesoundApiKey: false,
  legacyExternalCredentials: false, catalogConnected: false,
}
Object.assign(window, { localeAudit: { saves }, oxlycDesktop: { music: {
  getSettings: async () => structuredClone(view),
  setSettings: async (input: MusicSettingsUpdate) => { saves.push(structuredClone(input)); return structuredClone(view) },
} } })
for (const element of [document.documentElement, document.body, document.getElementById('root')!]) {
  element.style.height = 'auto'; element.style.overflow = 'visible'
}
function Filters() {
  useTranslation()
  return <nav aria-label="fixture-filters">{ORB_MEDIA_FILTERS.map(row => <button key={row.key}>{row.label}</button>)}</nav>
}
function App() {
  // Deliberately do not subscribe the fixture parent: each real child must update
  // itself on locale change, retaining its draft/state instead of being remounted.
  return <MantineProvider><main style={{ maxWidth: 900, padding: 24, margin: 'auto' }}>
    {/* The production panel is anchored to a canvas node; this fixture has no canvas. */}
    <style>{'.depth-video-panel { position: static; max-width: 100%; margin-top: 20px; }'}</style>
    <button onClick={() => setAppLocale('zh-CN')}>Chinese</button>
    <button onClick={() => setAppLocale('en')}>English</button>
    <Filters />
    <MusicSettingsSection />
    <DepthVideoParameterPanel node={{ id: 'depth', kind: 'video', status: 'idle', meta: {} } as GenerationCanvasNode} />
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
