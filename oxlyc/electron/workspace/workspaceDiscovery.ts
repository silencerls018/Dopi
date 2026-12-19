import fs from 'node:fs'
import path from 'node:path'
import { readWorkspaceManifestSummary } from './workspaceManifest'
import { workspaceOxlycDir } from './workspacePaths'
import type { WorkspaceProjectRecordV2 } from './workspaceTypes'

function removalMarker(root: string) {
  return path.join(workspaceOxlycDir(root), 'removed-from-library')
}

export function markWorkspaceRemoved(root: string): void {
  fs.mkdirSync(workspaceOxlycDir(root), { recursive: true })
  fs.writeFileSync(removalMarker(root), String(Date.now()), 'utf8')
}

// Shared by startup discovery and asset lookups after a folder rename.
function* workspaces(root: string): Generator<WorkspaceProjectRecordV2> {
  if (!fs.existsSync(root)) return
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue
    const folder = path.resolve(root, entry.name)
    try {
      if (fs.existsSync(removalMarker(folder))) continue
      const summary = readWorkspaceManifestSummary(folder)
      if (summary) yield { ...summary, lastKnownRootPath: folder }
    } catch (error) {
      console.warn('[workspace] Skipping inaccessible project folder', folder, error)
    }
  }
}

const discovered = new Set<string>()

export function discoverWorkspacesOnce(directory: string): WorkspaceProjectRecordV2[] {
  const root = path.resolve(directory)
  if (discovered.has(root) || !fs.existsSync(root)) return []
  const records = [...workspaces(root)]
  discovered.add(root)
  return records
}

export function resetWorkspaceDiscovery(): void {
  discovered.clear()
}

export function findMovedWorkspace(directory: string, id: string): string | null {
  if (id) for (const record of workspaces(directory)) {
    if (record.id === id) return record.lastKnownRootPath ?? null
  }
  return null
}
