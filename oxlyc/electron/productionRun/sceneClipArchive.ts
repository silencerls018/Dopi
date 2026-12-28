import { invalidFilenameCharacters } from '../shared/textCharacters'
import { createReadStream } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Zip, ZipPassThrough, strToU8 } from 'fflate'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { sceneClipText } from './sceneClipText'
import { sceneTakeKey, type SceneVideoExportRequest } from '../shared/sceneVideoExport'
import type { GenerationNodeResult } from '../shared/generationResult'

type VideoResult = GenerationNodeResult & { url: string }
type SavedNode = { id: string; kind: string; title?: string; shotIndex?: number; result?: VideoResult; history?: VideoResult[]; meta?: Record<string, unknown> }
type Canvas = { id: string; name: string; snapshot: { nodes: SavedNode[] } }
export type SceneClip = { title: string; nodeId: string; shotIndex?: number; shotIds: string[]; result: VideoResult }
export type SceneArchive = { projectId: string; canvasId: string; name: string; clips: SceneClip[] }
const MAX_ZIP_BYTES = 0xffffffff - 1024 * 1024
const safeName = (value: string) => value.replace(invalidFilenameCharacters, '_').trim().slice(0, 64).replace(/[. ]+$/, '') || sceneClipText().shot

export function resolveSceneArchive(payload: unknown, request: SceneVideoExportRequest): SceneArchive {
  const saved = payload as { generationCanvases?: Canvas[]; generationCanvas?: Canvas['snapshot']; activeGenerationCanvasId?: string } | null
  const scene = saved?.generationCanvases?.length ? saved.generationCanvases.find(row => row.id === request.canvasId)
    : saved?.generationCanvas && (saved.activeGenerationCanvasId || 'canvas-1-1') === request.canvasId
      ? { id: request.canvasId, name: '1-1', snapshot: saved.generationCanvas } : null
  if (!scene || !Array.isArray(scene.snapshot?.nodes)) throw new Error(sceneClipText().sceneMissing)
  const seen = new Set<string>()
  const clips = request.clips.map(({ nodeId, resultId }) => {
    const node = scene.snapshot.nodes.find(node => node.id === nodeId)
    const result = [node?.result, ...(node?.history || [])].find(row => row && sceneTakeKey(row) === resultId && row.type === 'video' && row.url)
    if (!node || !result || seen.has(nodeId)) throw new Error(sceneClipText().takeChanged)
    seen.add(nodeId)
    return { nodeId, title: node.title || sceneClipText().videoShot, shotIndex: node.shotIndex,
      shotIds: Array.isArray(node.meta?.directorPromptShotIds) ? node.meta.directorPromptShotIds.filter((id): id is string => typeof id === 'string') : [], result }
  })
  return { projectId: request.projectId, canvasId: scene.id, name: scene.name, clips }
}

export async function writeSceneClipArchive(filename: string, scene: SceneArchive,
  source: (clip: SceneClip) => Promise<AsyncIterable<Uint8Array>>) {
  const staging = path.join(path.dirname(filename), '.oxlyc-clips-' + randomUUID() + '.tmp')
  const file = await open(staging, 'wx', 0o600)
  let chunks: Uint8Array[] = [], archiveSize = 0
  const zip = new Zip((error, data) => {
    if (error) throw error
    archiveSize += data.length
    if (archiveSize > MAX_ZIP_BYTES) throw new Error(sceneClipText().tooLarge)
    chunks.push(data)
  })
  const flush = async () => {
    for (const chunk of chunks) await file.writeFile(chunk)
    chunks = []
  }
  try {
    const cuts = []
    for (const [index, clip] of scene.clips.entries()) {
      const bytes = await source(clip)
      let entry: ZipPassThrough | undefined, header = Buffer.alloc(0)
      let clipName = ''
      const start = () => {
        const type = sniffMediaContentType(header.subarray(0, 1024))
        const ext = ({ 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v',
          'video/mpeg': 'mpeg', 'video/ogg': 'ogv', 'video/x-msvideo': 'avi' } as Record<string, string>)[type || '']
        if (!ext) throw new Error(sceneClipText().invalidVideo(clip.title))
        clipName = String(index + 1).padStart(3, '0') + '-' + safeName(clip.title) + '.' + ext
        entry = new ZipPassThrough(clipName)
        zip.add(entry)
        entry.push(header)
        header = Buffer.alloc(0)
      }
      for await (const chunk of bytes) {
        if (!entry) {
          const n = Math.min(chunk.length, 512 - header.length)
          header = Buffer.concat([header, chunk.subarray(0, n)])
          if (header.length < 512) continue
          start()
          if (n < chunk.length) entry!.push(chunk.subarray(n))
        } else entry.push(chunk)
        await flush()
      }
      if (!entry) start()
      entry!.push(new Uint8Array(), true)
      await flush()
      cuts.push({ file: clipName, nodeId: clip.nodeId, resultId: clip.result.id, shotIndex: clip.shotIndex,
        shotIds: clip.shotIds, taskId: clip.result.taskId, assetId: clip.result.assetId, durationSeconds: clip.result.durationSeconds })
    }
    const list = new ZipPassThrough('scene.json')
    zip.add(list)
    list.push(strToU8(JSON.stringify({ projectId: scene.projectId, canvasId: scene.canvasId, scene: scene.name, clips: cuts }, null, 2)), true)
    zip.end()
    await flush()
    await file.close()
    await rename(staging, filename)
  } finally {
    zip.terminate()
    await file.close()
    await rm(staging, { force: true })
  }
}

export const sceneFileBytes = (filename: string): AsyncIterable<Uint8Array> => createReadStream(filename)
