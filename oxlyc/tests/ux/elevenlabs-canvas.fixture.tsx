import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import { Notifications } from '@mantine/notifications'
import '@mantine/notifications/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import NodeGenerationComposer from '../../src/workbench/generationCanvas/nodes/NodeGenerationComposer'
import BaseGenerationNode from '../../src/workbench/generationCanvas/nodes/BaseGenerationNode'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { preloadModelOptions, getCatalogHealth } from '../../src/config/modelCatalogCache'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { normalizeCatalogTaskResult } from '../../src/workbench/generationCanvas/runner/catalogTaskResultParse'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { elevenLabsOperation, type ElevenModel } from '../../electron/catalog/elevenLabsSchema'
import type { DesktopBridge } from '../../src/desktop/bridge'

function wav(seconds: number, withSignal = false) {
  const rate = 8000, bytes = new Uint8Array(44 + rate * seconds * 2), view = new DataView(bytes.buffer)
  const word = (offset: number, s: string) => [...s].forEach((c, i) => bytes[offset + i] = c.charCodeAt(0))
  word(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); word(8, 'WAVE'); word(12, 'fmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  word(36, 'data'); view.setUint32(40, bytes.length - 44, true)
  if (withSignal) {
    // A repeating arpeggio with rests makes the selection and seek positions verifiable on a real waveform.
    const notes = [220, 330, 415, 494, 277, 330, 370, 494]
    for (let i = 0; i < rate * seconds; i++) {
      const time = i / rate, beat = Math.floor(time * 2)
      const volume = (.6 + .3 * Math.sin(time * 1.7) + .1 * Math.cos(beat * 3)) * Math.exp(-2.7 * (time % .5))
      view.setInt16(44 + i * 2, Math.round(14000 * volume * Math.sin(2 * Math.PI * notes[beat % notes.length] * time)), true)
    }
  }
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}
const specs: ElevenModel[] = [
  { id: 'eleven_v4', name: 'Eleven v4', capability: 'speech', voices: [{ id: 'stock', name: '原有音色', category: 'premade' }] },
  { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo', capability: 'speech', voices: [{ id: 'stock', name: '原有音色', category: 'premade' }] },
  { id: 'music_v2_5', name: 'Music v2.5', capability: 'music' },
  { id: 'eleven_multilingual_sts_v2', name: 'Multilingual STS v2', capability: 'conversion', voices: [{ id: 'stock', name: '原有音色', category: 'premade' }] },
  { id: 'elevenlabs-stem-separation', name: '音乐分轨', capability: 'stems' },
]
const previewUrl = wav(5)
let libraryVoices = Array.from({ length: 10 }, (_, index) => ({ id: `voice-${index}`, name: `测试音色 ${index + 1}`, category: 'cloned', ...(index === 9 ? {} : { previewUrl }) }))
const audit = { clones: [] as unknown[], runs: [] as unknown[], verification: false, hold: false, error: '', release: () => {}, deletes: [] as unknown[], deleteError: '' }
window.oxlycDesktop = {
  tasks: { grantSpend: async () => ({ grantId: 'isolated-test-grant' }), run: async (input: unknown) => {
    audit.runs.push(input)
    return { id: `speech-${audit.runs.length}`, kind: 'text_to_audio', status: 'succeeded', assets: [{ type: 'audio', url: previewUrl }], raw: {} }
  } },
  music: { listVoices: async () => ({ voices: [...libraryVoices, { id: 'stock', name: '原有音色', category: 'premade', previewUrl }], slotsUsed: libraryVoices.length, voiceLimit: 10 }),
    deleteVoice: async (input: { voiceId: string; name: string; confirmed: boolean }) => {
      audit.deletes.push(input)
      if (audit.deleteError) throw new Error(audit.deleteError)
      if (input.confirmed !== true) throw new Error('Confirmation required')
      libraryVoices = libraryVoices.filter(voice => voice.id !== input.voiceId)
      return { voiceId: input.voiceId, message: `已删除音色「${input.name}」。已有配音文件保留。` }
    }, createVoice: async (input: unknown) => {
    audit.clones.push(input)
    if (audit.hold) await new Promise<void>(resolve => { audit.release = resolve })
    if (audit.error) throw new Error(audit.error)
    if (!audit.verification) specs.filter(m => m.capability === 'speech').forEach(m => m.voices!.push({ id: 'my-clone', name: '我的旁白', category: 'cloned' }))
    return { voiceId: 'my-clone', requiresVerification: audit.verification, message: audit.verification ? '音色已创建，需要先到官网完成验证。' : '音色「我的旁白」已创建。' }
  } },
  modelCatalog: {
    listVendors: async () => [{ key: 'elevenlabs', name: 'ElevenLabs', enabled: true, hasApiKey: true }],
    listModels: async () => specs.map(spec => ({ modelKey: spec.id, vendorKey: 'elevenlabs', kind: 'audio', enabled: true, labelZh: spec.name, meta: { elevenLabs: structuredClone(spec) } })),
    health: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
    listMappingsAsync: async () => specs.map(spec => ({ id: spec.id, vendorKey: 'elevenlabs', modelKey: spec.id, enabled: true, taskKind: 'text_to_audio', create: elevenLabsOperation(spec) })),
  }, projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) },
} as unknown as DesktopBridge
const params = new URLSearchParams(location.search)
await i18n.changeLanguage(params.has('en') ? 'en' : 'zh-CN')
await Promise.all([preloadModelOptions('audio'), getCatalogHealth()])
function load(seconds = 5, verification = false) {
  audit.verification = verification
  const source = { ...createGenerationNode({ id: 'source', kind: 'asset' }), title: '已上传的人声.wav', result: { type: 'audio' as const, url: wav(seconds), createdAt: 1 } }
  const target = { ...createGenerationNode({ id: 'target', kind: 'audio' }), prompt: '欢迎来到这里。', meta: { modelKey: 'eleven_v4', modelVendor: 'elevenlabs', vendor: 'elevenlabs', elevenLabs: structuredClone(specs[0]) } }
  canvas.getState().restoreSnapshot({ nodes: [source, target], edges: [], groups: [] })
  canvas.getState().startConnection('source')
  const connected = canvas.getState().connectToNode('target')
  if (!connected.ok) throw new Error('连接失败')
}
load()
Object.assign(window, { elevenCanvas: { canvas, audit, load, music: () => {
  const node = { ...createGenerationNode({ id: 'target', kind: 'audio' }), meta: { modelKey: 'music_v2_5', modelVendor: 'elevenlabs', vendor: 'elevenlabs', elevenLabs: structuredClone(specs[2]) } }
  canvas.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [] })
}, advanced: (index: number, seconds = 60, withSignal = false) => {
  const spec = specs[index]
  const source = { ...createGenerationNode({ id: 'source', kind: 'asset' }), title: withSignal ? '海岸序曲.wav' : '测试音频.wav', result: { id: 'source-result', type: 'audio' as const, url: wav(seconds, withSignal), createdAt: 1 } }
  const node = { ...createGenerationNode({ id: 'target', kind: 'audio' }), prompt: 'cinematic, piano, no vocals', meta: { modelKey: spec.id, modelVendor: 'elevenlabs', vendor: 'elevenlabs', elevenLabs: structuredClone(spec) } }
  canvas.getState().restoreSnapshot({ nodes: [source, node], edges: [], groups: [] })
  canvas.getState().startConnection('source')
  if (!canvas.getState().connectToNode('target').ok) throw new Error('音频连线失败')
}, stems: () => {
  const node = createGenerationNode({ id: 'target', kind: 'audio' })
  canvas.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [] })
  const result = normalizeCatalogTaskResult({ id: 'stems-task', kind: 'text_to_audio', status: 'succeeded', raw: { elevenLabsMode: 'stems' },
    assets: ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'].map(name => ({ type: 'audio', url: wav(60), assetName: `${name}.mp3`, durationSeconds: 60 })) }, node)
  canvas.getState().addNodeResult(node.id, result)
  canvas.getState().nodes.filter(n => n.meta?.stemSourceNodeId).forEach((n, index) => canvas.getState().updateNode(n.id, {
    position: { x: 15 + (index % 2) * 550, y: 60 + Math.floor(index / 2) * 150 },
  }))
  const snapshot = JSON.parse(JSON.stringify({ nodes: canvas.getState().nodes, edges: [], groups: [] }))
  canvas.getState().restoreSnapshot(snapshot)
}, request: () => {
  const state = canvas.getState(), node = state.nodes.find(n => n.id === 'target')!
  return buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, state) }).request
} } })
function App() {
  const node = canvas(s => s.nodes.find(n => n.id === 'target')!)
  const nodes = canvas(s => s.nodes)
  const stems = nodes.filter(n => n.meta?.stemSourceNodeId)
  if (params.has('strip')) return <MantineProvider forceColorScheme={params.has('dark') ? 'dark' : 'light'}>
    <div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0 }}>
      <div data-strip-stage style={{ transform: 'scale(' + (Number(params.get('zoom')) || 1) + ')', transformOrigin: '0 0' }}>
        <BaseGenerationNode node={node} selected />
      </div>
    </div>
  </MantineProvider>
  return <MantineProvider>{location.search.includes('feedback') && <Notifications position="top-right" />}<div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0, background: 'var(--oxlyc-bg)', overflow: 'auto' }}>
    {stems.length ? <div data-stem-results>{stems.map(stem => <BaseGenerationNode key={stem.id} node={stem} selected={false} />)}</div>
      : <div style={{ position: 'relative', width: '100%', height: 20, marginTop: 20 }}><NodeGenerationComposer node={node} visualSize={{ width: 320, height: 80 }} /></div>}
  </div></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
