import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const sidebarSource = fs.readFileSync(path.join(__dirname, '../explorer/ProjectExplorerSidebar.tsx'), 'utf8')
const browserSource = fs.readFileSync(path.join(__dirname, 'AssetBrowserPanel.tsx'), 'utf8')
const deletionSource = fs.readFileSync(path.join(__dirname, 'useAssetDeletion.ts'), 'utf8')

describe('asset browser work-surface persistence contract', () => {
  it('keeps the asset browser mounted while the sidebar or another rail tab is hidden', () => {
    expect(sidebarSource).toContain('data-sidebar-panel-keep-alive="true"')
    expect(sidebarSource).toContain('data-asset-browser-keep-alive="true"')
    expect(sidebarSource).toContain("<AssetBrowserPanel projectId={projectId} active={panelVisible && tab === 'asset-library'} />")
    expect(sidebarSource).not.toContain("tab === 'asset-library' ? (\n                  <React.Suspense")
  })

  it('keeps the same scroll container alive so its scrollTop and decoded thumbnails survive reopening', () => {
    expect(browserSource).toContain('data-asset-browser-scroll="true"')
    expect(browserSource).toContain('scrollPositions.set(scrollKey')
    expect(browserSource).toContain('element.scrollTop = saved')
    expect(browserSource).toContain('[overflow-anchor:none]')
  })

  it('offers a confirmed delete action from the asset context menu', () => {
    expect(browserSource).toContain('void handleDeleteAsset(contextMenu.asset)')
    expect(browserSource).toContain('const deleteAssets = useAssetDeletion(projectId, refresh)')
    expect(browserSource).toContain('await deleteAssets([asset])')
    expect(browserSource).toContain("t('assetLibrary.delete')")
    const confirmation = deletionSource.indexOf('const confirmed = await confirmDialog({')
    const cancelled = deletionSource.indexOf('if (!confirmed) return []')
    const deletion = deletionSource.indexOf('await deleteConfirmedLibraryAsset(asset, projectId)')
    expect(confirmation).toBeGreaterThan(-1)
    expect(cancelled).toBeGreaterThan(confirmation)
    expect(deletion).toBeGreaterThan(cancelled)
    expect(deletionSource).toContain('danger: true')
  })
})
