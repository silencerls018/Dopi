import React from 'react'
import { createRoot } from 'react-dom/client'
import { audioSample } from './fixtures/audioSample'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import { AssetBrowserDialog } from '../../src/workbench/assets/AssetBrowserDialog'
import AssetBrowserPanel from '../../src/workbench/assets/AssetBrowserPanel'
import AssetReference, { type AssetSlot } from '../../src/workbench/assets/AssetReference'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useCanvasPerformanceStore } from '../../src/media/canvasPerformanceStore'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import type { AssetRef } from '../../src/workbench/assets/assetTypes'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { PreviewRequest } from '../../electron/media/previewCacheContract'

const audit = { lookups: [] as PreviewRequest[], generated: [] as PreviewRequest[], confirmed: [] as AssetRef[] }
const params = new URLSearchParams(location.search)
Object.assign(window, { dialogAudit: audit })
window.oxlycDesktop = { previewCache: {
  lookup: async (requests: PreviewRequest[]) => {
    audit.lookups.push(...requests)
    return requests.map(request => ({ url: `/thumbnail/${encodeURIComponent(request.url)}-${request.profile}.png` }))
  },
  generate: async (request: PreviewRequest) => { audit.generated.push(request); throw new Error('Existing previews must be reused') },
} } as unknown as DesktopBridge
useCanvasPerformanceStore.setState({ enabled: new URLSearchParams(location.search).has('performance') })
useProjectCanvasStore.setState({ projectId: 'test', activeCanvasId: 'one', canvases: [] })
useGenerationCanvasStore.setState({ nodes: Array.from({ length: params.has('audio') ? 3 : params.has('reference') ? 12 : 500 }, (_, index) => ({
  id: `node-${index}`, title: `素材 ${String(index).padStart(3, '0')}`, kind: 'image',
  result: { id: `result-${index}`, type: params.has('audio') ? 'audio' : index % 2 ? 'video' : 'image', createdAt: 1_700_000_000_000 - index,
    url: params.has('audio') ? audioSample(index) : `oxlyc-local://asset/test/${index}.${index % 2 ? 'mp4' : 'png'}`,
    thumbnailUrl: `https://provider.invalid/original-${index}.png`,
  },
})) as GenerationCanvasNode[] })
function App() {
  const [open, setOpen] = React.useState(true)
  if (params.has('panel')) return <div style={{ width: 300, height: 700, display: 'flex', background: 'var(--oxlyc-paper)' }}><AssetBrowserPanel projectId="test" /></div>
  return <>{open ? <AssetBrowserDialog projectId="test" remainingByKind={{ image: 1, video: 1, audio: 1 }}
    onConfirm={assets => { audit.confirmed = assets }} onClose={() => setOpen(false)} /> : <button onClick={() => setOpen(true)}>Reopen</button>}</>
}

function ReferenceApp() {
  const [openSlotKey, setOpenSlotKey] = React.useState('')
  const [browseAllRequest, setBrowseAllRequest] = React.useState(0)
  const slots: AssetSlot[] = params.has('single')
    ? [{ key: 'frame', label: '首帧', form: 'single', accept: 'image', persistAsEdge: false, numbered: false, max: 1 }]
    : [{ key: 'images', label: '参考图', form: 'array', accept: 'image', persistAsEdge: false, numbered: true, max: 12 }]
  return <main style={{ padding: 80, width: 500 }}>
    <button onClick={() => setBrowseAllRequest(value => value + 1)}>Context add</button>
    <AssetReference slots={slots} valuesByKey={{}} projectId="test" compact={!params.has('regular')}
      openSlotKey={openSlotKey} uploadingSlotKey="" browseAllRequest={browseAllRequest}
      onTogglePicker={key => setOpenSlotKey(current => current === key ? '' : key)}
      onPick={(_slot, asset) => { audit.confirmed.push(asset); setOpenSlotKey('') }}
      onUpload={() => {}} onRemove={() => {}} />
  </main>
}
createRoot(document.getElementById('root')!).render(<MantineProvider>{params.has('reference') ? <ReferenceApp /> : <App />}</MantineProvider>)
