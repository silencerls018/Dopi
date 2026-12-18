import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/styles/globals.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/design/surfaces.css'
import '../../src/i18n'
import { buildOxlycTheme } from '../../src/design'
import { AudioTrimDialog } from '../../src/workbench/assets/AudioTrimDialog'
import type { AudioTrimInput } from '../../electron/audio/audioTrimContract'
import type { DesktopBridge } from '../../src/desktop/bridge'

// Real stereo PCM. The left channel carries the first phrase, the right the second.
// In both non-silent samples there is a two-second pause in the middle.
function recording(mode: string | null): string {
  const rate = 8000, frames = rate * 8
  const bytes = new Uint8Array(44 + frames * 4)
  const view = new DataView(bytes.buffer)
  const text = (offset: number, word: string) => bytes.set(new TextEncoder().encode(word), offset)
  text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true)
  view.setUint16(32, 4, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, frames * 4, true)
  if (mode !== 'silent') {
    const from = mode === 'no-padding' ? 0 : 1.25, to = mode === 'no-padding' ? 8 : 6.5
    for (let i = 0; i < frames; i++) {
      const t = i / rate
      if (t < from || t >= to || (t >= 3 && t < 5)) continue
      const amplitude = 3500 + 12000 * Math.abs(Math.sin(t * 11) * Math.cos(t * 4))
      view.setInt16(44 + i * 4 + (t < 3 ? 0 : 2), amplitude * Math.sin(2 * Math.PI * 220 * t), true)
    }
  }
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}

const params = new URLSearchParams(location.search)
const url = recording(params.get('sample'))
const audit = { calls: [] as AudioTrimInput[], saved: 0 }
Object.assign(window, { trimAudit: audit })
window.oxlycDesktop = {
  dramaAssets: (window as unknown as { trimLibrary?: DesktopBridge['dramaAssets'] }).trimLibrary,
  audio: {
    async trim(input: AudioTrimInput) {
      audit.calls.push(input)
      return { name: input.name, url: 'output.wav', durationSeconds: input.endSeconds - input.startSeconds }
    },
    async cancelTrim() {},
  },
} as unknown as DesktopBridge

export function AudioSilenceFixture() {
  const [open, setOpen] = React.useState(true)
  return open ? <AudioTrimDialog projectId="audio-test"
    asset={{ id: 'take-1', name: '湖边对白', kind: 'audio', audioTag: 'voice', renderUrl: url,
      source: 'canvas', origin: { source: 'canvas', nodeId: 'take-1' } }}
    onSaved={() => { audit.saved++ }} onClose={() => setOpen(false)} /> : null
}

createRoot(document.getElementById('root')!).render(
  <MantineProvider theme={buildOxlycTheme()} forceColorScheme={params.has('light') ? 'light' : 'dark'}>
    <AudioSilenceFixture />
  </MantineProvider>,
)
