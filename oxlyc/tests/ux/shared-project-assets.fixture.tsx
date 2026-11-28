import React from 'react'
import { createRoot } from 'react-dom/client'
import { useAllProjectAssets } from '../../src/workbench/assets/useAllProjectAssets'
import { CanvasProjectAssetsSession } from '../../src/workbench/assets/CanvasProjectAssetsSession'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import type { AssetRef } from '../../src/workbench/assets/assetTypes'
import type { DesktopBridge } from '../../src/desktop/bridge'

const canvasMode = new URLSearchParams(location.search).has('canvas')
if (canvasMode) useProjectCanvasStore.setState({ projectId: 'p' })
const fixture = {
  projectCalls: 0, assetCalls: 0, revision: 0, pause: new URLSearchParams(location.search).has('paused'),
  release: null as null | (() => void),
  listeners: new Set<(event: { projectId: string }) => void>(),
  snapshots: {} as Record<string, AssetRef[]>,
}
Object.assign(window, { sharedAssetsFixture: fixture })
window.oxlycDesktop = {
  projects: { listAsync: async () => { fixture.projectCalls++; return [{ id: 'p' }, { id: 'q' }] } },
  assets: {
    onUpdated(callback) { fixture.listeners.add(callback); return () => fixture.listeners.delete(callback) },
    async list({ projectId, cursor, limit }) {
      fixture.assetCalls++
      const revision = fixture.revision
      if (fixture.pause) {
        fixture.pause = false
        await new Promise<void>((resolve) => { fixture.release = resolve })
        fixture.release = null
      }
      const offset = Number(cursor || 0)
      const total = projectId === 'p' ? 520 + revision : 3
      const end = Math.min(offset + (limit || 500), total)
      return { items: Array.from({ length: end - offset }, (_, index) => ({
        id: String(offset + index), projectId, name: `version-${revision}-${offset + index}.png`,
        data: { relativePath: `${offset + index}.png`, mediaType: 'image' },
      })), cursor: end < total ? String(end) : null }
    },
  },
} as unknown as DesktopBridge
function Consumer({ id }: { id: number }) {
  const { assets, loading, refresh } = useAllProjectAssets(canvasMode ? 'p' : undefined)
  React.useEffect(() => {
    fixture.snapshots[id] = assets
    return () => { delete fixture.snapshots[id] }
  }, [id, assets])
  return <div data-consumer={id} data-loading={loading} data-count={assets.length}>
    {id}: {assets.length} <button onClick={() => refresh()}>Refresh {id}</button>
  </div>
}
function App() {
  const [count, setCount] = React.useState(3)
  const [session, setSession] = React.useState(canvasMode)
  const [nodeId, setNodeId] = React.useState('A')
  return <>
    {session && <CanvasProjectAssetsSession />}
    <button onClick={() => setSession(false)}>Leave canvas</button>
    <button onClick={() => { setNodeId((id) => id === 'A' ? 'B' : 'A'); setCount(1) }}>Switch node</button>
    <button onClick={() => setCount(1)}>One</button>
    <button onClick={() => setCount(3)}>Three</button>
    <button onClick={() => setCount(0)}>None</button>
    {Array.from({ length: count }, (_, id) => <Consumer key={`${nodeId}:${id}`} id={id} />)}
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
