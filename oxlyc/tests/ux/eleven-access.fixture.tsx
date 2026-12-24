import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/settings/modelConnections.css'
import { setAppLocale } from '../../src/i18n'
import { AssetVoiceCloneDialog } from '../../src/workbench/assets/AudioAssetActions'
import { OnboardingDrawer } from '../../src/ui/onboarding/OnboardingDrawer'
import type { ElevenConnectionAction, ElevenConnectionView } from '../../electron/catalog/elevenConnectionContract'

const params = new URLSearchParams(location.search)
setAppLocale(params.has('en') ? 'en' : 'zh-CN')
const connection: ElevenConnectionView = {
  mode: 'cli', connected: !params.has('missing'), hasApiKey: params.has('missing'), installed: true, enabled: true,
}
function vendors() {
  return [{
    key: 'elevenlabs', name: 'ElevenLabs', enabled: true, hasApiKey: connection.hasApiKey,
    elevenCli: connection.mode === 'cli' ? (connection.connected ? 'connected' : 'disconnected') : undefined,
  }]
}
const audit = { calls: [] as string[], uploads: 0 }
Object.assign(window, {
  accessAudit: audit,
  oxlycDesktop: {
    modelCatalog: {
      settingsSnapshot: async () => ({ vendors: vendors(), models: [], mappings: [] }),
      listVendorsAsync: async () => vendors(),
    },
    music: {
      elevenConnection: async (action: ElevenConnectionAction) => {
        audit.calls.push(action)
        if (action === 'disconnect') connection.connected = false
        if (action === 'api') connection.mode = 'api'
        return { ...connection }
      },
      createVoice: async () => { audit.uploads++ },
    },
  },
})

createRoot(document.getElementById('root')!).render(<MantineProvider forceColorScheme="dark">
  {params.has('clone') ? <AssetVoiceCloneDialog asset={{
    id: 'sample', kind: 'audio', name: 'sample.wav', source: 'project',
    origin: { source: 'project', projectId: 'fixture', relativePath: 'sample.wav' },
    renderUrl: 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==',
  }} projectId="fixture" onClose={() => {}} /> :
    <OnboardingDrawer includeLibtv={false} presentation="settings" />}
</MantineProvider>)
