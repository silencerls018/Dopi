import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { ensureExecutable } from '../export/ensureExecutable'
import { probeMediaMetadata } from '../export/mediaProbe'
import { previewDirectory, readPreviewSettings, servePreview, writePreviewSettings } from './previewCachePaths'
import type { PreviewCacheInfo, PreviewResult, PreviewRequest, PreviewProfile, PreviewResponse } from './previewCacheContract'
import { PREVIEW_MAX_EDGE, PREVIEW_SOURCE_UNAVAILABLE } from './previewCacheContract'

// Mutations and extraction share one queue: clearing cannot race a late file write.
let tail: Promise<unknown> = Promise.resolve()
function serial<T>(action: () => Promise<T>): Promise<T> {
  const job = tail.then(action)
  tail = job.catch(() => undefined)
  return job
}
function notifyPreviewInvalidation(projectId?: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('oxlyc:preview:invalidated', { projectId })
  }
}
export function previewFingerprint(file: string, size: number, mtimeMs: number, kind: string, profile: PreviewProfile = 'canvas'): string {
  return crypto.createHash('sha256').update(JSON.stringify([`v1-${PREVIEW_MAX_EDGE[profile]}`, file, size, mtimeMs, kind])).digest('hex')
}
const ownedFile = /^[a-f0-9]{64}\.(png|json)$/
async function managedFiles(directory: string) {
  try {
    const stat = await fs.lstat(directory)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Invalid cache directory')
    const entries = await fs.readdir(directory, { withFileTypes: true })
    return entries.filter((entry) => entry.isFile() && ownedFile.test(entry.name))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}
export async function previewCacheInfo(projectId: string): Promise<PreviewCacheInfo> {
  const directory = previewDirectory(projectId)
  const entries = await managedFiles(directory)
  let bytes = 0
  for (const entry of entries) bytes += (await fs.stat(path.join(directory, entry.name))).size
  return { ...readPreviewSettings(), path: directory, bytes, files: entries.filter((entry) => entry.name.endsWith('.png')).length }
}
export async function clearPreviewCache(projectId: string): Promise<PreviewCacheInfo> {
  const directory = previewDirectory(projectId)
  for (const entry of await managedFiles(directory)) await fs.unlink(path.join(directory, entry.name))
  return previewCacheInfo(projectId)
}
export function buildPreviewArgs(input: string, output: string, profile: PreviewProfile = 'canvas'): string[] {
  const size = PREVIEW_MAX_EDGE[profile]
  return ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-filter_threads', '1', '-i', input,
    '-map', '0:v:0', '-an', '-sn', '-frames:v', '1', '-vf', `scale=w='min(${size},iw)':h='min(${size},ih)':force_original_aspect_ratio=decrease`, '-threads', '1', '-update', '1', output]
}
async function renderPreview(input: string, output: string, profile: PreviewProfile = 'canvas'): Promise<void> {
  const executable = resolveFfmpegPath()
  if (!executable) throw new Error('FFmpeg unavailable')
  ensureExecutable(executable)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, buildPreviewArgs(input, output, profile), { windowsHide: true })
    try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* OS may deny priority changes. */ }
    let error = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('Preview generation timed out')) }, 45_000)
    child.stderr?.on('data', (chunk) => { error = (error + String(chunk)).slice(-1000) })
    child.on('error', (reason) => { clearTimeout(timer); reject(reason) })
    child.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(error || 'Preview generation failed')) })
  })
}
async function sourceFileStat(input: string) {
  try {
    const stat = await fs.stat(input)
    return stat.isFile() ? stat : null
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
    throw error
  }
}
async function previewTarget(payload: PreviewRequest) {
  if (payload.kind !== 'image' && payload.kind !== 'video') throw new Error('Unsupported preview kind')
  if (payload.profile !== undefined && !Object.hasOwn(PREVIEW_MAX_EDGE, payload.profile)) throw new Error('Unsupported preview profile')
  const owner = parseOxlycLocalAssetUrl(payload.url)
  if (!owner || owner.projectId !== payload.projectId) throw new Error('Preview requires a local project asset')
  // Remove URL syntax before decoding. A literal %23 belongs to the filename.
  const input = absolutePathFromLocalAssetUrl(payload.url.split(/[?#]/, 1)[0], payload.projectId)
  if (!input) return null
  const sourceStat = await sourceFileStat(input)
  if (!sourceStat) return null
  const directory = previewDirectory(payload.projectId)
  const key = previewFingerprint(input, sourceStat.size, sourceStat.mtimeMs, payload.kind, payload.profile)
  const output = path.join(directory, `${key}.png`)
  const metadataPath = path.join(directory, `${key}.json`)
  return { input, directory, output, metadataPath, sourceStat }
}
async function readCachedPreview(output: string, metadataPath: string): Promise<PreviewResult | null> {
  try {
    const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8')) as Omit<PreviewResult, 'url'>
    if ((await fs.stat(output)).size > 0) return { ...metadata, url: servePreview(output) }
  } catch { /* Missing or interrupted cache entries are rebuilt. */ }
  return null
}
// Read-only fast lane: never launches FFmpeg, waits for idle, or queues behind extraction.
export async function lookupPreviews(payloads: PreviewRequest[]): Promise<Array<PreviewResponse | null>> {
  if (!Array.isArray(payloads) || payloads.length > 512) throw new Error('Invalid preview lookup batch')
  const results: Array<PreviewResponse | null> = []
  for (let offset = 0; offset < payloads.length; offset += 8) {
    results.push(...await Promise.all(payloads.slice(offset, offset + 8).map(async (payload) => {
      try {
        const target = await previewTarget(payload)
        if (!target) return PREVIEW_SOURCE_UNAVAILABLE
        return await readCachedPreview(target.output, target.metadataPath)
      } catch { return PREVIEW_SOURCE_UNAVAILABLE }
    })))
  }
  return results
}
export async function generatePreview(payload: PreviewRequest): Promise<PreviewResponse> {
  const target = await previewTarget(payload)
  if (!target) return PREVIEW_SOURCE_UNAVAILABLE
  const { input, directory, output, metadataPath, sourceStat } = target
  const cached = await readCachedPreview(output, metadataPath)
  if (cached) return cached
  await fs.mkdir(directory, { recursive: true })
  await managedFiles(directory)
  const temp = path.join(directory, `tmp-${crypto.randomUUID().slice(0, 12)}.png`)
  try {
    // Derive from the smallest suitable cached variant. Never upscale a smaller
    // preview, or resolve the project again for each size being checked.
    const requestedEdge = PREVIEW_MAX_EDGE[payload.profile ?? 'canvas']
    let source = input
    let sourceMetadata: PreviewResult | null = null
    const largerProfiles = (Object.keys(PREVIEW_MAX_EDGE) as PreviewProfile[])
      .filter(profile => PREVIEW_MAX_EDGE[profile] > requestedEdge)
      .sort((a, b) => PREVIEW_MAX_EDGE[a] - PREVIEW_MAX_EDGE[b])
    for (const profile of largerProfiles) {
      const key = previewFingerprint(input, sourceStat.size, sourceStat.mtimeMs, payload.kind, profile)
      const candidate = path.join(directory, `${key}.png`)
      const metadata = await readCachedPreview(candidate, path.join(directory, `${key}.json`))
      if (metadata) { source = candidate; sourceMetadata = metadata; break }
    }
    const metadata = sourceMetadata ?? await probeMediaMetadata(input)
    await renderPreview(source, temp, payload.profile)
    if (!(await fs.stat(temp)).size) throw new Error('Empty preview')
    await fs.rename(temp, output)
    const info = { width: metadata.width, height: metadata.height, durationSeconds: metadata.durationSeconds }
    await fs.writeFile(metadataPath, JSON.stringify(info))
    return { ...info, url: servePreview(output) }
  } catch (error) {
    // A removal can also race probing or extraction. Keep real decoder and
    // cache-write errors visible when the original is still there.
    if (!await sourceFileStat(input)) return PREVIEW_SOURCE_UNAVAILABLE
    throw error
  } finally { await fs.unlink(temp).catch(() => undefined) }
}
export function registerPreviewCacheIpc(): void {
  ipcMain.handle('oxlyc:preview:lookup', (_event, payload) => lookupPreviews(payload))
  ipcMain.handle('oxlyc:preview:generate', (_event, payload) => serial(() => generatePreview(payload)))
  ipcMain.handle('oxlyc:preview:info', (_event, id: string) => serial(() => previewCacheInfo(id)))
  ipcMain.handle('oxlyc:preview:clear', (_event, id: string) => serial(async () => {
    const info = await clearPreviewCache(id)
    notifyPreviewInvalidation(id)
    return info
  }))
  ipcMain.handle('oxlyc:preview:configure', async (_event, payload) => {
    const picked = payload.directory === 'choose' ? await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] }) : null
    return serial(async () => {
      const settings = readPreviewSettings()
      const previousDirectory = settings.directory
      if (typeof payload.retainOnDisable === 'boolean') settings.retainOnDisable = payload.retainOnDisable
      if (payload.directory === 'default') settings.directory = null
      if (picked && !picked.canceled && picked.filePaths[0]) settings.directory = picked.filePaths[0]
      writePreviewSettings(settings)
      if (settings.directory !== previousDirectory) notifyPreviewInvalidation()
      return previewCacheInfo(payload.projectId)
    })
  })
}
