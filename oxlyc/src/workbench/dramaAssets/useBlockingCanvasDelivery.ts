import { useEffect } from 'react'
import { blockingCanvasName } from '../../../electron/shared/blockingCanvasName'
import type { SceneBlockingBridge, SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import type { GenerationNodeResult } from '../../../electron/shared/generationResult'
import type { SceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { getDesktopBridge } from '../../desktop/bridge'
import { useToastStore } from '../../ui/toast'
import { flushProjectCanvasEvents } from '../generationCanvas/events/canvasEventEmitter'
import { applyAssistantSceneRequest } from '../project/assistantSceneCanvas'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import {
  isWorkbenchProjectPersistenceReady,
  persistActiveWorkbenchProjectNow,
} from '../project/workbenchProjectSession'

function lastDelivered(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
async function canvasName(sceneId: string) {
  if (blockingCanvasName(sceneId, '') === sceneId) return sceneId
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sceneId))
  const prefix = Array.from(new Uint8Array(digest).slice(0, 4), (value) => value.toString(16).padStart(2, '0')).join('')
  return blockingCanvasName(sceneId, prefix)
}

export async function deliverSceneBlockingToCanvas(
  projectId: string,
  snapshot: SceneBlockingSnapshot,
  api: SceneBlockingBridge,
  current: () => boolean,
) {
  const record = snapshot.record
  if (!record || snapshot.sourceIssue || snapshot.canvasUnlinked) return
  const canvasId = snapshot.canvasId || record.canvasId
  const scene = canvasId || (await canvasName(record.sceneId))
  const drafts: NonNullable<Extract<SceneCanvasRequest, { action: 'place' }>['drafts']> = []
  const results = new Map<string, GenerationNodeResult>()
  for (const slot of ['A', 'B'] as const) {
    const frame = record[slot]
    const image = frame.image
    if (!(slot === 'A' ? snapshot.readyA : snapshot.readyB) || !image?.syncToCanvas || !frame.prompt) continue
    const key = 'blocking:' + record.sceneId + ':' + slot
    const receipt = JSON.stringify([projectId, record.sceneId, slot])
    if (
      canvasId &&
      lastDelivered('dopi.blocking.canvas.' + receipt) === JSON.stringify([canvasId, image.mediaKey])
    )
      continue
    drafts.push({
      key,
      kind: 'image',
      blocking: { sceneId: record.sceneId, slot },
      prompt: frame.prompt,
      title: record.sceneId + (slot === 'A' ? ' · 开场站位' : ' · 走位后'),
      ...(slot === 'B' && image.referenceImageKey && record.A.image && { references: [record.A.image.url] }),
    })
    results.set(key, {
      id: key + ':' + image.mediaKey,
      type: 'image',
      url: image.url,
      assetName: image.name,
      createdAt: Date.now(),
    })
  }
  if (!drafts.length || !current()) return
  const store = useProjectCanvasStore.getState()
  if (canvasId && !store.canvases.some((c) => c.id === canvasId))
    throw new Error('关联的画布已移除，请在「按场制作」重新关联。')
  const placed = applyAssistantSceneRequest(
    projectId,
    store.activeCanvasId,
    { action: 'place', scene, drafts },
    [],
    results,
  )
  await flushProjectCanvasEvents(projectId)
  if (!current() || (await persistActiveWorkbenchProjectNow())?.id !== projectId) return
  if (!canvasId) {
    const latest = await api.inspect({ projectId, sceneId: record.sceneId })
    const linked = latest.canvasId || latest.record?.canvasId
    if (!current() || !latest.record || latest.canvasUnlinked || (linked && linked !== placed.canvasId)) return
    if (!linked)
      await api.save({
        projectId,
        sceneId: record.sceneId,
        expectedRevision: latest.record.revision,
        patch: { canvasId: placed.canvasId },
      })
  }
  for (const draft of drafts) {
    const slot = draft.blocking!.slot
    try {
      localStorage.setItem(
        'dopi.blocking.canvas.' + JSON.stringify([projectId, record.sceneId, slot]),
        JSON.stringify([placed.canvasId, record[slot].image!.mediaKey]),
      )
    } catch {
      /* Stable canvas draft keys also deduplicate without storage. */
    }
  }
}

export function useBlockingCanvasDelivery(projectId: string) {
  useEffect(() => {
    const api = getDesktopBridge()?.sceneBlocking
    if (!api || !projectId) return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const current = () =>
      alive && useProjectCanvasStore.getState().projectId === projectId && isWorkbenchProjectPersistenceReady(projectId)
    let chain = Promise.resolve()
    function queue(sceneId: string) {
      if (!api || !alive) return
      const bridge = api
      const toastId = 'blocking-canvas:' + JSON.stringify([projectId, sceneId])
      chain = chain
        .then(async () => {
          if (!current()) return
          await deliverSceneBlockingToCanvas(projectId, await bridge.inspect({ projectId, sceneId }), bridge, current)
          if (current()) useToastStore.getState().remove(toastId)
        })
        .catch((error) => {
          if (current())
            useToastStore
              .getState()
              .push({
                id: toastId,
                type: 'error',
                ttl: false,
                message:
                  sceneId + ' 场站位图已保存，放入画布失败。' + String(error instanceof Error ? error.message : error),
                actionLabel: '重试放入画布',
                onAction: () => queue(sceneId),
              })
        })
    }
    const off = api.onChanged((change) => {
      if (change.projectId === projectId) queue(change.sceneId)
    })
    const scan = async () => {
      if (!alive) return
      if (!current()) {
        timer = setTimeout(() => void scan(), 400)
        return
      }
      try {
        const saved = await api.list({ projectId })
        for (const row of saved)
          if (row.sceneId && (row.record?.A.image?.syncToCanvas || row.record?.B.image?.syncToCanvas))
            queue(row.sceneId)
      } catch (error) {
        if (current()) console.error('[scene-blocking] Could not restore canvas delivery', error)
      }
    }
    void scan()
    return () => {
      alive = false
      clearTimeout(timer)
      off()
    }
  }, [projectId])
}
