import fs from 'node:fs'
import path from 'node:path'
import { localAssetUrl, stableAssetId } from './assetPaths'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'

export const ASSET_ALIASES_FILE = '.oxlyc/asset-path-aliases.json'
export type AssetPathAliases = { version: 1; projectId: string; paths: Record<string, string> }
const cache = new Map<string, { stamp: string; value: AssetPathAliases }>()

export function readAssetPathAliases(root: string): AssetPathAliases | null {
  const file = path.join(root, ASSET_ALIASES_FILE)
  try {
    const stat = fs.statSync(file), stamp = `${stat.mtimeMs}:${stat.size}`
    const cached = cache.get(file)
    if (cached?.stamp === stamp) return cached.value
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as AssetPathAliases
    if (value.version !== 1 || typeof value.projectId !== 'string' || !value.paths || Array.isArray(value.paths) || typeof value.paths !== 'object') return null
    for (const [from, to] of Object.entries(value.paths)) {
      if (!/\.bin$/i.test(from) || typeof to !== 'string' || !/\.(png|jpe?g|webp|gif|avif|bmp|ico|tiff|heic|svg)$/i.test(to)) return null
      resolveWorkspaceRelativePath(root, from)
      resolveWorkspaceRelativePath(root, to)
    }
    cache.set(file, { stamp, value })
    return value
  } catch { return null }
}

/** Old event logs and external references retain their addresses after a rename. */
export function resolveAliasedAssetPath(root: string, relative: string): string {
  const original = resolveWorkspaceRelativePath(root, relative)
  const target = readAssetPathAliases(root)?.paths[relative.replace(/\\/g, '/')]
  if (!target) return original
  const resolved = resolveWorkspaceRelativePath(root, target)
  return fs.existsSync(resolved) ? resolved : original
}

export function assetAliasReplacements(root: string, aliases: AssetPathAliases): Map<string, string> {
  const replacements = new Map<string, string>()
  for (const [from, to] of Object.entries(aliases.paths)) {
    replacements.set(localAssetUrl(aliases.projectId, from), localAssetUrl(aliases.projectId, to))
    replacements.set(stableAssetId(aliases.projectId, from), stableAssetId(aliases.projectId, to))
    replacements.set(path.resolve(root, from), path.resolve(root, to))
    replacements.set(from, to)
  }
  return replacements
}

/** Exact paths/IDs plus embedded local URLs; never substring-replace filenames or remote URLs. */
export function rewriteAssetReferences<T>(input: T, replacements: ReadonlyMap<string, string>): T {
  const text = (value: string): string => replacements.get(value) ?? value.replace(/oxlyc-local:\/\/asset\/[^\s"'<>`\\)\]}]+/g, url => {
    const offset = url.search(/[?#]/)
    const base = offset < 0 ? url : url.slice(0, offset)
    return (replacements.get(base) ?? base) + (offset < 0 ? '' : url.slice(offset))
  })
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value)
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) {
      const next = value.map(visit)
      return next.some((item, i) => item !== value[i]) ? next : value
    }
    const record = value as Record<string, unknown>, next: Record<string, unknown> = {}
    let changed = false
    for (const [key, item] of Object.entries(record)) {
      const newKey = text(key), newItem = visit(item)
      if (Object.prototype.hasOwnProperty.call(next, newKey)) throw new Error(`Asset reference key collision: ${newKey}`)
      Object.defineProperty(next, newKey, { value: newItem, enumerable: true, writable: true, configurable: true })
      changed ||= newKey !== key || newItem !== item
    }
    return changed ? next : value
  }
  return visit(input) as T
}

export function canonicalizeProjectAssetReferences<T>(root: string, input: T): T {
  const aliases = readAssetPathAliases(root)
  return aliases ? rewriteAssetReferences(input, assetAliasReplacements(root, aliases)) : input
}
