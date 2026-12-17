import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { ASSET_ALIASES_FILE, canonicalizeProjectAssetReferences, rewriteAssetReferences } from '../assets/assetPathAliases'
import { localAssetUrl, stableAssetId } from '../assets/assetPaths'
import { mediaIndexPath } from '../assets/managedMedia'
import { desktopT } from '../i18n'
import type { PackagePreview, PackageScope, PackageSelection, PackageSummary } from '../shared/projectPackage'
import { normalizeWorkspaceProjectRecord } from '../workspace/workspaceTypes'
import { fields, packageCatalog, readPackageJson, type CatalogItem } from './packageAssets'
import { packagePayload } from './packagePayload'
import { writeProjectArchive, type PackageEntry } from './projectArchive'

export async function planProjectPackage(directory: string, id: string) {
  const root = await fs.realpath(directory)
  const record = await readPackageJson(root, '.oxlyc/project.json') ?? await readPackageJson(root, 'project.json')
  if (!record || record.id !== id || typeof record.name !== 'string' || !record.name) {
    throw new Error(desktopT('workspace.projectUnavailable'))
  }
  const source = fields(record.payload ?? record)
  const payload = await readPackageJson(root, ASSET_ALIASES_FILE, true)
    ? canonicalizeProjectAssetReferences(root, source) : source
  const canvas = packagePayload(payload, id, false)
  const project = packagePayload(payload, id, true)
  const catalog = await packageCatalog(root, id, new Set([...project.refs.paths, ...canvas.refs.paths]))
  const layout = !!await readPackageJson(root, '.oxlyc/media-layout.json', true)

  function select(scope: PackageScope) {
    const { clean, refs } = scope === 'canvas' ? canvas : project
    const chosen = new Set<CatalogItem>(scope === 'project' ? catalog.files.values() : [])
    for (const item of refs.embedded.values()) chosen.add(item)
    const missing = new Set(refs.unavailable)
    const unresolved = new Map<string, string>()
    for (const key of refs.paths) {
      const item = catalog.lookup(key)
      if (item) chosen.add(item)
      else {
        missing.add(key)
        // A partial export must not keep a live pointer to the sender's project.
        unresolved.set(localAssetUrl(id, key), '')
      }
    }
    for (const key of refs.ids) {
      const item = catalog.byId.get(key)
      if (item) chosen.add(item)
    }
    const assets = [...chosen].sort((a, b) => a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0)
    const bytes = assets.reduce((sum, item) => sum + item.size, 0)
    const hash = createHash('sha256').update(JSON.stringify([id, scope, record?.name, layout, clean, [...missing]]))
    for (const item of assets) hash.update(JSON.stringify([item.relative, item.size, item.mtimeMs, item.meta]))
    const stamp = hash.digest('hex')
    const summary: PackageSummary = {
      count: assets.length, bytes, files: assets.map(item => item.relative), unavailable: missing.size, stamp,
    }
    return { summary, assets, clean: unresolved.size ? rewriteAssetReferences(clean, unresolved) : clean }
  }

  const scopes = { canvas: select('canvas'), project: select('project') }
  const preview: PackagePreview = {
    canvasName: canvas.canvasName, canvas: scopes.canvas.summary, project: scopes.project.summary,
  }
  return { root, id, name: record.name, layout, scopes, preview }
}

type Plan = Awaited<ReturnType<typeof planProjectPackage>>

function editableEntries(plan: Plan, scope: PackageScope): PackageEntry[] {
  // A filtered copy must never resolve to an existing, unfiltered local project
  // when the recipient imports both packages, or the sender checks the ZIP.
  const newId = 'workspace-' + randomUUID()
  const { assets, clean } = plan.scopes[scope]
  const replacements = new Map<string, string>()
  const entries: PackageEntry[] = []
  if (plan.layout) entries.push({ relative: '.oxlyc/media-layout.json', json: { version: 1 } })
  for (const { key, relative, meta } of assets) {
    for (const from of [relative, key]) {
      replacements.set(localAssetUrl(plan.id, from), localAssetUrl(newId, key))
      replacements.set(stableAssetId(plan.id, from), stableAssetId(newId, key))
    }
    if (Object.keys(meta).length) entries.push({ relative: relative + '.meta', json: meta })
    if (meta.mediaKey) entries.push({ relative: mediaIndexPath(key), json: { key, paths: [relative] } })
  }
  const time = Date.now()
  const manifest = normalizeWorkspaceProjectRecord({
    id: newId, version: 2, name: plan.name, createdAt: time, updatedAt: time,
    payload: rewriteAssetReferences(clean, replacements),
  })
  entries.push({ relative: '.oxlyc/project.json', json: manifest })
  return entries
}

export async function saveProjectPackage(plan: Plan, selection: PackageSelection, destination: string) {
  const { summary, assets } = plan.scopes[selection.scope]
  if (summary.stamp !== selection.stamp) throw new Error(desktopT('workspace.packageChanged'))
  if (!assets.length && selection.mode === 'media') throw new Error(desktopT('workspace.noPackageAssets'))
  const entries: PackageEntry[] = selection.mode === 'edit' ? [...assets, ...editableEntries(plan, selection.scope)] : assets
  await writeProjectArchive(plan.root, destination, entries)
}
