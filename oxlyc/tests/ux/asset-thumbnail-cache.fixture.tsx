import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import { AssetBrowserThumb } from '../../src/workbench/assets/AssetBrowserThumb'
import { VirtualAssetGrid } from '../../src/workbench/assets/VirtualAssetGrid'
import { useCanvasPerformanceStore } from '../../src/media/canvasPerformanceStore'
import type { AssetRef } from '../../src/workbench/assets/assetTypes'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { PreviewRequest } from '../../electron/media/previewCacheContract'

const audit = { lookups: 0, generated: [] as PreviewRequest[], originalRequests: 0 }
const disk = new Map<string, { url: string }>()
const revisions = new Map<string, number>()
let assetsUpdated: ((payload: { projectId: string }) => void) | undefined
let cacheInvalidated: ((payload: { projectId?: string }) => void) | undefined
const key = (request: PreviewRequest) => JSON.stringify(request)
const assets: AssetRef[] = Array.from({ length: 500 }, (_, index) => ({
  id: String(index), name: `Asset ${index}`, kind: index % 2 ? 'video' : 'image',
  renderUrl: `oxlyc-local://asset/test/${index}.png`, source: 'project',
  origin: { source: 'project', projectId: 'test', relativePath: `${index}.png` },
}))
window.oxlycDesktop = {
  assets: { onUpdated: (callback: typeof assetsUpdated) => { assetsUpdated = callback; return () => { assetsUpdated = undefined } } },
  previewCache: {
    onInvalidated: (callback: typeof cacheInvalidated) => { cacheInvalidated = callback; return () => { cacheInvalidated = undefined } },
    lookup: async (requests: PreviewRequest[]) => { audit.lookups++; return requests.map(request => disk.get(key(request)) || null) },
    generate: async (request: PreviewRequest) => {
      audit.generated.push(request)
      const result = { durationSeconds: request.kind === 'video' ? 61 : undefined, url: `/thumbnail/${encodeURIComponent(request.url)}-${request.profile}-v${revisions.get(request.url) || 0}.png` }
      disk.set(key(request), result)
      return result
    },
  },
} as unknown as DesktopBridge
Object.assign(window, { thumbnailAudit: audit,
  replaceSource: () => {
    const url = assets[0].renderUrl
    revisions.set(url, (revisions.get(url) || 0) + 1)
    for (const request of disk.keys()) if (JSON.parse(request).url === url) disk.delete(request)
    assetsUpdated?.({ projectId: 'test' })
  },
  clearPreviews: () => { disk.clear(); cacheInvalidated?.({ projectId: 'test' }) },
})
useCanvasPerformanceStore.setState({ enabled: new URLSearchParams(location.search).has('performance') })
function App() {
  const [active, setActive] = React.useState(true)
  const [mounted, setMounted] = React.useState(true)
  const [scroll, setScroll] = React.useState<HTMLDivElement | null>(null)
  return <main style={{ padding: 24, display: 'flex', gap: 32 }}>
    <aside data-hover-zone style={{ width: 420 }} onPointerEnter={() => setActive(true)} onPointerLeave={() => setActive(false)}>
      <div style={{ height: 36 }}>素材库</div>
      <div data-panel hidden={!active}>
        {mounted && <div data-asset-browser-scroll ref={setScroll} style={{ height: 480, overflow: 'auto', width: 420 }}>
          <VirtualAssetGrid assets={assets} tileSize={160} scrollElement={scroll} renderAsset={asset =>
            <div key={asset.id} data-asset={asset.id} style={{ height: 115, overflow: 'hidden' }}>
              <AssetBrowserThumb asset={asset} active={active} tileSize={160} playSize={20} />
            </div>} />
        </div>}
      </div>
    </aside>
    <button style={{ height: 40 }} onClick={() => setMounted(value => !value)}>Mount</button>
  </main>
}
createRoot(document.getElementById('root')!).render(<MantineProvider><App /></MantineProvider>)
