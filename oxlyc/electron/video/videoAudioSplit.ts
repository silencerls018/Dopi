import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { getSettingsRoot } from '../settings/settingsRoot'
import { writeJsonFileAtomic } from '../jsonFile'
import { projectDirById, readProject } from '../projects/repository'
import { moveAssetFile, type LocalAssetRecord } from '../assets/projectAssetStore'
import { broadcastAssetsUpdated } from '../assets/assetEvents'
import { probeMediaMetadata } from '../export/mediaProbe'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { resolveVideoLocalPath } from './extractVideoFrame'
import { runFfmpegProcess } from './runFfmpegProcess'
import { planVideoAudioSplit, videoAudioSplitArgs, VideoAudioSplitError } from './videoAudioSplitPlan'
import type { VideoAudioSplitInput, VideoAudioSplitJob, VideoAudioSplitKey } from './videoAudioSplitContract'

const live = new Map<string, AbortController>()
let queue: Promise<unknown> = Promise.resolve()
function directory(projectId: string): string {
  if (typeof projectId !== 'string' || !projectId || !projectDirById(projectId)) throw new Error('项目不存在。')
  return path.join(getSettingsRoot(), 'video-audio-splits', crypto.createHash('sha256').update(projectId).digest('hex'))
}
function jobFile(key: VideoAudioSplitKey): string {
  if (!/^[a-f0-9-]{36}$/i.test(key.requestId)) throw new Error('无效的视频分离任务编号。')
  return path.join(directory(key.projectId), `${key.requestId}.json`)
}
export const videoAudioSplitEvents = new EventEmitter()
function save(job: VideoAudioSplitJob) {
  writeJsonFileAtomic(jobFile(job), job)
  videoAudioSplitEvents.emit('changed', { projectId: job.projectId, canvasId: job.canvasId })
}
function read(key: VideoAudioSplitKey): VideoAudioSplitJob {
  const job = JSON.parse(fs.readFileSync(jobFile(key), 'utf8')) as VideoAudioSplitJob
  if (job.projectId !== key.projectId || job.requestId !== key.requestId) throw new Error('视频分离任务归属不匹配。')
  if (job.state === 'running' && !live.has(job.requestId)) {
    job.state = 'failed'; job.errorCode = 'interrupted'; job.error = '应用曾中断，请重新分离。'; save(job)
  }
  return job
}

export function listVideoAudioSplits(input: { projectId: string; canvasId: string }): VideoAudioSplitJob[] {
  const dir = directory(input.projectId)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(name => /^[a-f0-9-]{36}\.json$/i.test(name)).flatMap(name => {
    const job = read({ projectId: input.projectId, requestId: name.slice(0, -5) })
    return job.canvasId === input.canvasId && !job.acknowledged ? [job] : []
  }).sort((a, b) => b.startedAt - a.startedAt)
}

function launch(job: VideoAudioSplitJob): VideoAudioSplitJob {
  const controller = new AbortController()
  live.set(job.requestId, controller)
  job.state = 'running'; save(job)
  queue = queue.catch(() => {}).then(() => execute(job, controller.signal))
    .catch(error => console.error('[video-audio-split]', error instanceof Error ? error.message : String(error)))
    .finally(() => live.delete(job.requestId))
  return { ...job }
}

export function startVideoAudioSplit(input: VideoAudioSplitInput): VideoAudioSplitJob {
  if (!input || ['projectId', 'canvasId', 'sourceNodeId', 'sourceResultId', 'sourceUrl'].some(key => {
    const value = input[key as keyof VideoAudioSplitInput]
    return typeof value !== 'string' || !value || value.length > 8192
  }) || typeof input.sceneName !== 'string') throw new Error('视频分离参数无效。')
  const file = jobFile(input)
  if (fs.existsSync(file)) {
    const previous = read(input)
    if (previous.sourceUrl !== input.sourceUrl || previous.canvasId !== input.canvasId || previous.sourceNodeId !== input.sourceNodeId
      || previous.sourceResultId !== input.sourceResultId) throw new Error('同一任务编号不能用于不同视频。')
    return previous
  }
  const existing = listVideoAudioSplits(input).find(job => job.sourceNodeId === input.sourceNodeId
    && job.sourceResultId === input.sourceResultId && job.sourceUrl === input.sourceUrl && ['running', 'choosing', 'success'].includes(job.state))
  if (existing) return existing
  return launch({ ...input, state: 'running', startedAt: Date.now() })
}

export function chooseVideoAudioSplitTrack(input: VideoAudioSplitKey & { audioTrackIndex: number }): VideoAudioSplitJob {
  const job = read(input)
  if (job.state !== 'choosing' || !job.tracks?.some(track => track.index === input.audioTrackIndex)) throw new Error('请选择有效的音轨。')
  job.audioTrackIndex = input.audioTrackIndex
  return launch(job)
}

export function cancelVideoAudioSplit(input: VideoAudioSplitKey): VideoAudioSplitJob {
  const job = read(input)
  if (job.state === 'running' || job.state === 'choosing') {
    live.get(job.requestId)?.abort()
    job.state = 'cancelled'; save(job)
  }
  return job
}

export function acknowledgeVideoAudioSplit(input: VideoAudioSplitKey): void {
  const job = read(input)
  if (job.state === 'running' || job.state === 'choosing') return
  job.acknowledged = true; save(job)
}

function rollbackAssets(projectId: string, requestId: string, assets: LocalAssetRecord[]): void {
  const root = projectDirById(projectId)
  if (!root) return
  for (const asset of assets) {
    const file = path.resolve(asset.data.absolutePath)
    const relative = path.relative(path.resolve(root), file)
    if (relative.startsWith('..') || path.isAbsolute(relative) || !path.basename(file).includes(requestId)) continue
    for (const target of [file, `${file}.meta`]) fs.rmSync(target, { force: true })
  }
  broadcastAssetsUpdated(projectId)
}

async function execute(job: VideoAudioSplitJob, signal: AbortSignal): Promise<void> {
  let source: Awaited<ReturnType<typeof resolveVideoLocalPath>> | undefined
  let temp = ''
  const assets: LocalAssetRecord[] = []
  const check = () => { if (signal.aborted) throw new Error('Cancelled') }
  try {
    check()
    source = await resolveVideoLocalPath(job.sourceUrl, job.projectId)
    check()
    const metadata = await probeMediaMetadata(source.filePath)
    check()
    job.tracks = metadata.audioTracks || []
    if (!job.tracks.length) throw new VideoAudioSplitError('no_audio', '该视频没有音频。')
    if (job.audioTrackIndex === undefined && job.tracks.length > 1) { job.state = 'choosing'; save(job); return }
    const track = job.tracks.find(item => item.index === job.audioTrackIndex) || (job.audioTrackIndex === undefined ? job.tracks[0] : undefined)
    if (!track) throw new Error('所选音轨不存在，请重新分离。')
    job.audioTrackIndex = track.index
    let plan = planVideoAudioSplit(metadata, track)
    const ffmpeg = resolveFfmpegPath()
    if (!ffmpeg) throw new Error('找不到 FFmpeg。')
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-av-split-'))
    const videoPath = path.join(temp, `silent.${plan.video.ext}`)
    await runFfmpegProcess(ffmpeg, videoAudioSplitArgs(source.filePath, videoPath, '', track, plan, 'video'),
      (code, stderr) => new Error(`分离失败 (${code}): ${stderr}`), { signal, timeoutMs: 30 * 60_000 })
    check()
    const videoMeta = await probeMediaMetadata(videoPath)
    // Container duration can include an audio tail. Use the actual copied video duration for alignment.
    plan = planVideoAudioSplit({ ...metadata, durationSeconds: videoMeta.durationSeconds }, track)
    const audioPath = path.join(temp, `audio.${plan.audio.ext}`)
    await runFfmpegProcess(ffmpeg, videoAudioSplitArgs(source.filePath, '', audioPath, track, plan, 'audio'),
      (code, stderr) => new Error(`分离失败 (${code}): ${stderr}`), { signal, timeoutMs: 30 * 60_000 })
    check()
    const audioMeta = await probeMediaMetadata(audioPath)
    if (videoMeta.kind !== 'video' || videoMeta.hasAudio || audioMeta.kind !== 'audio'
      || !videoMeta.durationSeconds || !audioMeta.durationSeconds) throw new Error('分离结果校验失败。')
    check()
    // Both files are verified before publication. Roll back only files created by this job.
    const project = readProject(job.projectId)
    if (!project) throw new Error('原项目已不存在，分离结果未写入。')
    const canvases = (project.payload as { generationCanvases?: { id: string; name: string }[] } | undefined)?.generationCanvases
    if (Array.isArray(canvases)) {
      const canvas = canvases.find(item => item.id === job.canvasId)
      if (!canvas) throw new Error('原画布已删除，分离结果未写入。')
      job.sceneName = canvas.name
    }
    const meta = { kind: 'generated', source: 'video-audio-split', sourceNodeId: job.sourceNodeId, splitJobId: job.requestId, sceneName: job.sceneName }
    assets.push(moveAssetFile(job.projectId, videoPath, `silent-${job.requestId}.${plan.video.ext}`, plan.video.mime, meta) as LocalAssetRecord)
    assets.push(moveAssetFile(job.projectId, audioPath, `audio-${job.requestId}.${plan.audio.ext}`, plan.audio.mime, meta) as LocalAssetRecord)
    job.video = { url: assets[0].data.url, contentType: plan.video.mime, durationSeconds: videoMeta.durationSeconds, width: videoMeta.width, height: videoMeta.height }
    job.audio = { url: assets[1].data.url, contentType: plan.audio.mime, durationSeconds: audioMeta.durationSeconds }
    job.state = 'success'; save(job)
  } catch (error) {
    rollbackAssets(job.projectId, job.requestId, assets)
    delete job.video; delete job.audio
    job.state = signal.aborted ? 'cancelled' : 'failed'
    job.errorCode = error instanceof VideoAudioSplitError ? error.code : 'processing_failed'
    job.error = error instanceof Error ? error.message : String(error)
    save(job)
  } finally {
    source?.cleanup()
    // Only a directory created above in the system temp root is eligible for recursive cleanup.
    if (temp && path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-av-split-')) {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }
}
