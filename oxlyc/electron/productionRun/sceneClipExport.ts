import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { z } from 'zod'
import { projectIdFromUrl } from '../ai/canvasProjectWindow'
import { readProject } from '../projects/repository'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { sanitizeDownloadName } from '../assets/downloadAsset'
import { hardenedFetch } from '../hardenedFetch'
import { resolveSceneArchive, sceneFileBytes, writeSceneClipArchive } from './sceneClipArchive'
import { sceneClipText } from './sceneClipText'
import type { SceneVideoExportResult } from '../shared/sceneVideoExport'

const id = z.string().min(1).max(512)
const schema = z.object({ projectId: id, canvasId: id, clips: z.array(z.object({ nodeId: id, resultId: z.string().min(1).max(16384) })).min(1).max(4096) })
export async function exportSceneClips(event: IpcMainInvokeEvent, value: unknown): Promise<SceneVideoExportResult> {
  const request = schema.parse(value)
  if (event.senderFrame?.parent || projectIdFromUrl(event.sender.getURL()) !== request.projectId) throw new Error(sceneClipText().wrongProject)
  const scene = resolveSceneArchive(readProject(request.projectId)?.payload, request)
  const parent = BrowserWindow.fromWebContents(event.sender)
  const options = { defaultPath: sanitizeDownloadName(scene.name) + sceneClipText().suffix, filters: [{ name: 'ZIP', extensions: ['zip'] }] }
  const target = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (target.canceled || !target.filePath) return { canceled: true }
  await writeSceneClipArchive(target.filePath, scene, async clip => {
    const url = clip.result.url
    const local = absolutePathFromLocalAssetUrl(url, scene.projectId)
    if (local) return sceneFileBytes(local)
    if (!/^https?:\/\//i.test(url)) throw new Error(sceneClipText().invalidUrl(clip.title))
    const response = await hardenedFetch(url, { timeoutMs: 300_000, maxBytes: 1024 * 1024 * 512 })
    if (response.truncated || response.status < 200 || response.status > 299) throw new Error(sceneClipText().downloadFailed(clip.title))
    return (async function* () { yield response.bytes })()
  })
  return { canceled: false, path: path.normalize(target.filePath), clipCount: scene.clips.length }
}
