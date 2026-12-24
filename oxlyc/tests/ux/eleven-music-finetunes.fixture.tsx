import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/nodes/elevenLabsAudioPanel.css'
import { ElevenMusicFinetunes } from '../../src/workbench/music/ElevenMusicFinetunes'
import type { MusicFinetune, MusicFinetuneBridge, MusicFinetuneRequest } from '../../electron/catalog/musicFinetuneContract'
import type { DesktopBridge } from '../../src/desktop/bridge'

const mine: MusicFinetune = {
  id: 'mine', name: '落日与钢琴', model: 'music_v2_5', owner: 'self', visibility: 'private',
  tags: ['warm', 'nostalgia'], genre: 'Classical', status: 'completed', progress: 1,
}
let rows: MusicFinetune[] = [
  mine,
  { ...mine, id: 'library', name: 'Chamber Orchestra', owner: 'elevenlabs', visibility: 'public', model: 'music_v2' },
  { ...mine, id: 'workspace', name: '共享风格', owner: 'workspace', visibility: 'workspace' },
]
const audit: MusicFinetuneRequest[] = []
const musicFinetunes: MusicFinetuneBridge = async request => {
  audit.push(request)
  switch (request.action) {
    case 'pick': return { ok: true, selection: { token: 'fixture', tracks: [{ name: 'demo.wav', seconds: 75 }] }, rows: [] }
    case 'list': return { ok: true, rows }
    case 'get': return { ok: true, rows: [{ ...mine, id: request.id }] }
    case 'create': {
      const row = { ...mine, ...request.fields, id: 'trained', status: 'in_progress' as const, progress: 0.43 }
      rows = [row, ...rows]
      return { ok: true, rows: [row] }
    }
    case 'update': {
      const row = { ...request.previous, ...request.fields }
      rows = rows.map(prev => prev.id === row.id ? row : prev)
      return { ok: true, rows: [row] }
    }
    case 'delete':
      rows = rows.filter(prev => prev.id !== request.previous.id)
      return { ok: true, rows: [] }
  }
}
window.oxlycDesktop = { music: { musicFinetunes } } as unknown as DesktopBridge
Object.assign(window, { audit })
await i18n.changeLanguage(location.search.includes('english') ? 'en' : 'zh-CN')
function App() {
  const [selection, setSelection] = React.useState({ id: '', name: '' })
  return <MantineProvider forceColorScheme={location.search.includes('english') ? 'dark' : 'light'}>
    <section className="eleven-audio-panel" style={{ maxWidth: 400 }}>
      <ElevenMusicFinetunes key={selection.id} value={selection.id} selectedName={selection.name} disabled={false}
        modelKey="music_v2_5" onChange={(id, name) => setSelection({ id, name })} />
      <output>{selection.id}</output>
    </section>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
