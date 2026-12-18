import { useEffect } from 'react'
import { create } from 'zustand'
import type { VideoAudioSplitBridge, VideoAudioSplitJob } from '../../../../electron/video/videoAudioSplitContract'
import { getDesktopBridge } from '../../../desktop/bridge'
import { toast } from '../../../ui/toast'
import i18n from '../../../i18n'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { getActiveWorkbenchProjectId, isWorkbenchProjectPersistenceReady, persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { addVideoAudioSplitResult } from './videoAudioSplitResult'
import { announceSavedAudio } from '../../assets/audioSaveFeedback'
import { validCleanup, validSteps, type AudioAction, type AudioStep } from '../../../../electron/shared/audioCleanup'

export const useVideoAudioSplitStore = create<{ jobs: VideoAudioSplitJob[] }>(() => ({ jobs: [] }))
const delivered = new Set<string>()
const reported = new Set<string>()
const starting = new Set<string>()
function remember(job: VideoAudioSplitJob) {
  useVideoAudioSplitStore.setState(state => ({ jobs: [job, ...state.jobs.filter(item => item.requestId !== job.requestId)] }))
}

// Read from this exact result. Replacing a clip or switching versions must not
// leave behind disabled actions from an older result on the same node.
export function appliedAudioSteps(node: GenerationCanvasNode): AudioStep[] {
  const params = node.result?.provenance?.params
  return params?.action === 'audio-cleanup' && validSteps(params.audioSteps) ? params.audioSteps : []
}

export async function startNodeVideoAudioSplit(node: GenerationCanvasNode, action?: AudioAction): Promise<void> {
  const projectId = getActiveWorkbenchProjectId(), canvas = getActiveProjectCanvasIdentity()
  const api = getDesktopBridge()?.video?.splitAudio
  const cleanup = action && { action, previous: appliedAudioSteps(node) }
  if (cleanup && !validCleanup(cleanup)) return
  if (!api || !projectId || !canvas || !node.result?.url || node.result.type !== (cleanup ? 'audio' : 'video')) {
    toast(i18n.t(cleanup ? 'assetLibrary.cleanup.unavailable' : 'generationCommon.videoSplit.unavailable'), 'error'); return
  }
  const key = `${projectId}/${canvas.id}/${node.id}`
  if (starting.has(key)) return
  starting.add(key)
  try {
    remember(await api.start({ requestId: crypto.randomUUID(), projectId, canvasId: canvas.id, sceneName: canvas.name,
      sourceNodeId: node.id, sourceResultId: node.result.id, sourceUrl: node.result.url, ...(cleanup && { cleanup }) }))
  } catch (error) { toast(String(error), 'error') }
  finally { starting.delete(key) }
}

export async function chooseNodeSplitTrack(job: VideoAudioSplitJob, audioTrackIndex: number): Promise<void> {
  try { const value = await getDesktopBridge()?.video?.splitAudio?.chooseTrack({ ...job, audioTrackIndex }); if (value) remember(value) }
  catch (error) { toast(String(error), 'error') }
}
export async function cancelNodeVideoAudioSplit(job: VideoAudioSplitJob): Promise<void> {
  try { const value = await getDesktopBridge()?.video?.splitAudio?.cancel(job); if (value) remember(value) }
  catch (error) { toast(String(error), 'error') }
}

/** Keep completed jobs pending until their owning canvas is ready and the audio node is saved. */
export function useVideoAudioSplitDelivery(enabled = true): void {
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  useEffect(() => {
    const api = getDesktopBridge()?.video?.splitAudio
    if (!enabled || !api || !projectId || !canvasId) return
    return startVideoAudioSplitDelivery(projectId, canvasId, api)
  }, [enabled, projectId, canvasId])
}

export function startVideoAudioSplitDelivery(projectId: string, canvasId: string, api: VideoAudioSplitBridge) {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let reading = false, queued = false
  const current = () => !stopped && getActiveWorkbenchProjectId() === projectId && getActiveProjectCanvasIdentity()?.id === canvasId
  const poll = async () => {
    if (stopped) return
    if (reading) { queued = true; return }
    reading = true
    let retry = true
    try {
      const jobs = await api.list({ projectId, canvasId })
      if (!current() || queued) return
      // A receipt is authoritative on open. After that, only pending work
      // needs a timer. Older bridges lack notifications and keep polling.
      retry = !api.onChanged || jobs.some(job => job.state !== 'choosing')
      if (jobs.length || useVideoAudioSplitStore.getState().jobs.length) useVideoAudioSplitStore.setState({ jobs })
      for (const job of jobs) {
        if (!current() || !isWorkbenchProjectPersistenceReady(projectId)) break
        if (job.state === 'success') {
          const result = delivered.has(job.requestId) ? 'existing' : addVideoAudioSplitResult(job)
          if (result === 'deferred') continue
          delivered.add(job.requestId)
          if (result === 'source_missing') {
            if (!reported.has(job.requestId)) {
              reported.add(job.requestId)
              toast(i18n.t(job.cleanup ? 'assetLibrary.cleanup.missing' : 'generationCommon.videoSplit.sourceMissing'), 'info')
            }
            await api.acknowledge(job)
          } else {
            if (result === 'added') {
              const shown = !job.cleanup && job.audio && announceSavedAudio({
                action: 'split', projectId, sourceNodeId: job.sourceNodeId,
                requestId: job.requestId, url: job.audio.url,
              })
              if (!shown) toast(i18n.t(job.cleanup ? 'assetLibrary.cleanup.done' : 'generationCommon.videoSplit.done'), 'success')
            }
            const saved = await persistActiveWorkbenchProjectNow()
            if (saved?.id === projectId) await api.acknowledge(job)
          }
        } else if (job.state === 'failed' || job.state === 'cancelled') {
          if (job.state === 'failed' && !reported.has(job.requestId)) {
            reported.add(job.requestId)
            toast(job.errorCode === 'no_audio' ? i18n.t('generationCommon.videoSplit.noAudio') : job.error || i18n.t('generationCommon.videoSplit.failed'), 'error')
          }
          await api.acknowledge(job)
        }
      }
    } catch (error) {
      // Keep the durable receipt pending; a failed save/list must never cause another split.
      if (current() && !reported.has(`poll:${projectId}:${canvasId}`)) {
        reported.add(`poll:${projectId}:${canvasId}`)
        console.warn('[video-audio-split]', error)
      }
    } finally {
      reading = false
      if (!stopped && (queued || retry)) timer = setTimeout(poll, queued ? 0 : 1000)
      queued = false
    }
  }
  // Subscribe before reading to cover changes during project restoration.
  const unwatch = api.onChanged?.(change => {
    if (stopped || change.projectId !== projectId || change.canvasId !== canvasId) return
    clearTimeout(timer)
    if (reading) queued = true
    else timer = setTimeout(poll, 0)
  })
  void poll()
  return () => { stopped = true; clearTimeout(timer); unwatch?.() }
}
