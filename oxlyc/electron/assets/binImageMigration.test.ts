import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { applyBinImageMigration, planBinImageMigration } from '../../scripts/lib/binImageMigration'
import { localAssetUrl, stableAssetId } from './assetPaths'
import { ASSET_ALIASES_FILE, canonicalizeProjectAssetReferences, readAssetPathAliases, resolveAliasedAssetPath, rewriteAssetReferences } from './assetPathAliases'

const temporary: string[] = []
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
afterEach(() => { for (const dir of temporary.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
function fixture(id = 'p1') {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-image-migration-'))
  temporary.push(parent)
  const root = path.join(parent, 'project')
  fs.mkdirSync(path.join(root, '.oxlyc'), { recursive: true })
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(root, 'assets/photo.bin'), png)
  fs.writeFileSync(path.join(root, 'assets/photo.bin.meta'), JSON.stringify({ originalUrl: 'https://example.invalid/photo.png' }))
  const url = localAssetUrl(id, 'assets/photo.bin')
  const manifest = { id, name: id, payload: { generationCanvas: { nodes: [{ id: 'node', position: { x: 17, y: 23 }, result: { url, assetId: stableAssetId(id, 'assets/photo.bin') }, history: [{ url }] }] } } }
  fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify(manifest))
  return { root, parent, url, manifest }
}

it('migrates verified image bytes, sidecars, current/history references, IDs and folder keys, with verified backups and old URL compatibility', () => {
  const f = fixture()
  fs.writeFileSync(path.join(f.root, '.oxlyc/folders.json'), JSON.stringify({ membership: { [f.url]: 'portraits' } }))
  fs.writeFileSync(path.join(f.root, 'assets/video.bin'), Buffer.from('000000186674797069736f6d', 'hex'))
  fs.writeFileSync(path.join(f.root, 'assets/unknown.bin'), 'unknown')
  fs.mkdirSync(path.join(f.root, '.oxlyc/events'))
  const eventFile = path.join(f.root, '.oxlyc/events/log-0.jsonl')
  fs.writeFileSync(eventFile, JSON.stringify({ old: f.url }))
  const plan = planBinImageMigration([f.root])
  expect(plan.projects[0].moves).toHaveLength(1)
  expect(plan.projects[0].skipped).toHaveLength(2)
  const backup = path.join(f.parent, 'backup')
  applyBinImageMigration(plan, backup)
  const saved = JSON.parse(fs.readFileSync(path.join(f.root, '.oxlyc/project.json'), 'utf8'))
  const node = saved.payload.generationCanvas.nodes[0]
  expect(node.position).toEqual({ x: 17, y: 23 })
  expect(node.id).toBe('node')
  expect(node.result.url).toBe(f.url.replace('.bin', '.png'))
  expect(node.history[0].url).toBe(node.result.url)
  expect(node.result.assetId).toBe(stableAssetId('p1', 'assets/photo.png'))
  expect(fs.readFileSync(path.join(f.root, 'assets/photo.png'))).toEqual(png)
  expect(fs.readFileSync(path.join(backup, 'project-0/assets/photo.bin'))).toEqual(png)
  expect(fs.existsSync(path.join(f.root, 'assets/photo.bin'))).toBe(false)
  expect(fs.existsSync(path.join(f.root, 'assets/photo.bin.meta'))).toBe(false)
  expect(fs.existsSync(path.join(f.root, 'assets/photo.png.meta'))).toBe(true)
  expect(resolveAliasedAssetPath(f.root, 'assets/photo.bin')).toBe(path.join(f.root, 'assets/photo.png'))
  expect(JSON.parse(fs.readFileSync(path.join(f.root, '.oxlyc/folders.json'), 'utf8')).membership[node.result.url]).toBe('portraits')
  expect(fs.readFileSync(eventFile, 'utf8')).toBe(JSON.stringify({ old: f.url }))
  expect(canonicalizeProjectAssetReferences(f.root, f.manifest)).toEqual(saved)
  expect(planBinImageMigration([f.root]).projects[0]).toMatchObject({ moves: [], edits: [] })
})

it('avoids overwriting existing files and rewrites cross-project URLs', () => {
  const a = fixture('a'), b = fixture('b')
  fs.writeFileSync(path.join(a.root, 'assets/photo.png'), 'existing image')
  fs.writeFileSync(path.join(b.root, '.oxlyc/project.json'), JSON.stringify({ ...b.manifest, remoteReference: a.url }))
  const plan = planBinImageMigration([a.root, b.root])
  expect(plan.projects[0].moves[0].to).toBe('assets/photo-recovered-1.png')
  applyBinImageMigration(plan, path.join(a.parent, 'backup'))
  expect(fs.readFileSync(path.join(a.root, 'assets/photo.png'), 'utf8')).toBe('existing image')
  expect(JSON.parse(fs.readFileSync(path.join(b.root, '.oxlyc/project.json'), 'utf8')).remoteReference).toBe(a.url.replace('.bin', '-recovered-1.png'))
})

it('refuses a stale plan when the project or original changed', () => {
  const f = fixture(), plan = planBinImageMigration([f.root])
  fs.appendFileSync(path.join(f.root, '.oxlyc/project.json'), ' ')
  expect(() => applyBinImageMigration(plan, path.join(f.parent, 'backup'))).toThrow('Project changed')
  expect(fs.existsSync(path.join(f.root, 'assets/photo.bin'))).toBe(true)
  expect(fs.existsSync(path.join(f.root, 'assets/photo.png'))).toBe(false)
})

it('preserves query/hash suffixes and rewrites embedded local URLs without changing remote URLs or similar names', () => {
  const f = fixture(), to = f.url.replace('.bin', '.png')
  expect(rewriteAssetReferences({ exact: f.url + '?v=1#crop', markdown: `![image](${f.url})`, remote: 'https://example.com/photo.bin', name: 'assets/photo.bin-extra' }, new Map([[f.url, to]])))
    .toEqual({ exact: to + '?v=1#crop', markdown: `![image](${to})`, remote: 'https://example.com/photo.bin', name: 'assets/photo.bin-extra' })
})

it('rejects aliases outside the project boundary', () => {
  const f = fixture()
  fs.writeFileSync(path.join(f.root, ASSET_ALIASES_FILE), JSON.stringify({ version: 1, projectId: 'p1', paths: { 'assets/photo.bin': '../outside.png' } }))
  expect(readAssetPathAliases(f.root)).toBe(null)
  expect(resolveAliasedAssetPath(f.root, 'assets/photo.bin')).toBe(path.join(f.root, 'assets/photo.bin'))
  expect(() => planBinImageMigration([f.root])).toThrow('Invalid aliases')
})

it('recovers a proven collapsed batch before replacing the bin extension', () => {
  const f = fixture()
  fs.writeFileSync(path.join(f.root, 'assets/second.bin'), png)
  const urls = ['https://example.invalid/photo.png', 'https://example.invalid/second.png']
  fs.writeFileSync(path.join(f.root, 'assets/second.bin.meta'), JSON.stringify({ originalUrl: urls[1] }))
  const result = { id: 'node-task-1', taskId: 'task', type: 'image', url: f.url, providerUrl: urls[0], raw: { data: { id: 'task', status: 'completed', result: { images: [{ url: urls }] } } } }
  fs.writeFileSync(path.join(f.root, '.oxlyc/project.json'), JSON.stringify({ ...f.manifest, result }))
  const plan = planBinImageMigration([f.root])
  expect(plan.projects[0].repairedResults).toBe(1)
  applyBinImageMigration(plan, path.join(f.parent, 'backup'))
  expect(JSON.parse(fs.readFileSync(path.join(f.root, '.oxlyc/project.json'), 'utf8')).result.url).toBe(localAssetUrl('p1', 'assets/second.png'))
})
