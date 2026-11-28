import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, expect, it } from 'vitest'
import { resolveSceneArchive, sceneFileBytes, writeSceneClipArchive } from './sceneClipArchive'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
function result(id: string, type = 'video') { return { id, type, url: 'oxlyc-local://asset/p/' + id, taskId: 'task-' + id } }
const nodes = [{ id: 'a', title: '甲', kind: 'video', result: result('a-new'), history: [result('a-old')], meta: { directorPromptShotIds: ['S1', 'S2'] } },
  { id: 'b', title: '乙', kind: 'cthink', result: result('b-new'), history: [result('image', 'image')] }]
const saved = { generationCanvases: [{ id: 'scene-a', name: '第一场', snapshot: { nodes } },
  { id: 'scene-b', name: '第二场', snapshot: { nodes: [{ id: 'elsewhere', kind: 'video', result: result('other') }] } }] }
const request = { projectId: 'p', canvasId: 'scene-a', clips: [{ nodeId: 'b', resultId: 'b-new' }, { nodeId: 'a', resultId: 'a-old' }] }

it('archives the chosen original videos under ordered filenames with a matching edit list', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'oxlyc-scene-clips-')); roots.push(root)
  const scene = resolveSceneArchive(saved, request), output = path.join(root, 'scene.zip')
  const clipBytes = (id: string) => Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypisom'), Buffer.from(id), Buffer.alloc(2 ** 16)])
  await writeSceneClipArchive(output, scene, async clip => (async function* () {
    const data = clipBytes(clip.result.id)
    yield data.subarray(0, 5); yield data.subarray(5, 8000); yield data.subarray(8000)
  })())
  const files = unzipSync(await readFile(output))
  expect(Object.keys(files)).toEqual(['001-乙.mp4', '002-甲.mp4', 'scene.json'])
  expect(Buffer.from(files['002-甲.mp4'])).toEqual(clipBytes('a-old'))
  const manifest = JSON.parse(strFromU8(files['scene.json']))
  expect(manifest.clips.map((clip: { resultId: string }) => clip.resultId)).toEqual(['b-new', 'a-old'])
  expect(manifest.clips[1]).toMatchObject({ nodeId: 'a', shotIds: ['S1', 'S2'], taskId: 'task-a-old' })
})

it('keeps an existing export intact when a later clip is corrupt', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'oxlyc-scene-clips-')); roots.push(root)
  const output = path.join(root, 'existing.zip')
  await writeFile(output, 'old export')
  await expect(writeSceneClipArchive(output, resolveSceneArchive(saved, request), async clip => (async function* () {
    yield clip.nodeId === 'b' ? Buffer.from([0x1a, 0x45, 0xdf, 0xa3]) : Buffer.from('not video')
  })())).rejects.toThrow('可识别的视频')
  expect(await readFile(output, 'utf8')).toBe('old export')
  expect(await readdir(root)).toEqual(['existing.zip'])
})

it('resolves only exact saved scene, node and video take IDs', () => {
  expect(() => resolveSceneArchive(saved, { ...request, clips: [{ nodeId: 'elsewhere', resultId: 'other' }] })).toThrow()
  expect(() => resolveSceneArchive(saved, { ...request, clips: [{ nodeId: 'b', resultId: 'image' }] })).toThrow()
  expect(() => resolveSceneArchive(saved, { ...request, clips: [request.clips[0], request.clips[0]] })).toThrow()
  expect(() => resolveSceneArchive(saved, { ...request, canvasId: 'unknown' })).toThrow()
})

it('retains playable H.264 frames and audio samples in exported originals', async () => {
  const ffmpeg = createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path
  const root = await mkdtemp(path.join(os.tmpdir(), 'oxlyc-scene-clips-')); roots.push(root)
  const media = path.join(root, 'source.mp4'), archive = path.join(root, 'scene.zip')
  const flags = ['-nostdin', '-hide_banner', '-loglevel', 'error']
  execFileSync(ffmpeg, [...flags, '-f', 'lavfi', '-i', 'color=blue:s=64x64:r=10', '-f', 'lavfi', '-i', 'sine=440',
    '-t', '0.3', '-c:v', 'libx264', '-c:a', 'aac', '-threads', '1', media], { windowsHide: true, timeout: 20_000 })
  await writeSceneClipArchive(archive, resolveSceneArchive(saved, request), async () => sceneFileBytes(media))
  const extracted = unzipSync(await readFile(archive))['002-甲.mp4']
  expect(Buffer.from(extracted).equals(await readFile(media))).toBe(true)
  const second = path.join(root, 'exported.mp4')
  await writeFile(second, extracted)
  execFileSync(ffmpeg, [...flags, '-i', second, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], { windowsHide: true, timeout: 20_000 })
})
