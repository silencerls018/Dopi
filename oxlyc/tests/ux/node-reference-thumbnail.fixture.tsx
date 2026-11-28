import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import { AssetThumb } from '../../src/workbench/assets/AssetTile'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { PreviewRequest } from '../../electron/media/previewCacheContract'
import type { AssetRef } from '../../src/workbench/assets/assetTypes'

const audit = { filmstrips: 0, generated: [] as PreviewRequest[] }
Object.assign(window, { referenceAudit: audit })
window.oxlycDesktop = {
  previewCache: {
    lookup: async (requests: PreviewRequest[]) => requests.map(() => null),
    generate: async (request: PreviewRequest) => {
      audit.generated.push(request)
      if (new URLSearchParams(location.search).has('fail')) throw new Error('Missing source')
      return { url: `/thumbnail/${encodeURIComponent(request.url)}.png` }
    },
  },
  video: { extractFilmstrip: async () => { audit.filmstrips++; return { url: '/image/filmstrip.png', tiles: 16 } } },
} as unknown as DesktopBridge
function App() {
  const [visible, setVisible] = React.useState(true)
  return <main>
    <button onClick={() => setVisible(!visible)}>Toggle</button>
    {visible && Array.from({ length: 6 }, (_, index) => {
      const kind = index % 2 ? 'video' : 'image'
      const asset = { id: String(index), name: `Reference ${index}`, kind,
        renderUrl: `oxlyc-local://asset/source-project/ref-${index}.${kind === 'image' ? 'png' : 'mp4'}`,
        source: 'project', origin: { source: 'project', projectId: 'source-project', relativePath: `ref-${index}` },
      } as AssetRef
      return <div key={index} style={{ position: 'relative', display: 'inline-flex', width: 56, height: 56 }}>
        <AssetThumb asset={asset} referencePreview />
      </div>
    })}
  </main>
}
createRoot(document.getElementById('root')!).render(<MantineProvider><App /></MantineProvider>)
