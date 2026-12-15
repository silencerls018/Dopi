import { shotBlockingPendingOf } from '../../../../electron/shared/shotBlockingDraft'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { originDocument, type GenerationOrigin } from './generationOwner'

export function formalShotImage(node?: GenerationCanvasNode) {
  const video = node?.meta?.blockingForVideoNodeId
  return node?.kind === 'image' && typeof video === 'string' && !!video && node.meta?.sceneDraftKey === 'shot-blocking:'+video
}

export function chargeableBatchIds(ids: string[], nodes: readonly GenerationCanvasNode[]) {
  const byId = new Map(nodes.map(n => [n.id,n]))
  return ids.filter(id => {
    const node = byId.get(id)
    return !formalShotImage(node) || !(node?.result?.type === 'image' && node.result.url) &&
      shotBlockingPendingOf(node?.meta)?.mode !== 'reuse'
  })
}

const running = new Map<string,Promise<GenerationNodeResult>>()
export async function runBatchShot(origin: GenerationOrigin, id: string, generate: () => Promise<GenerationNodeResult>) {
  const read = () => originDocument(origin)?.nodes.find(n => n.id === id)
  const initial = read()
  if (!initial || !formalShotImage(initial)) return generate()
  const key = JSON.stringify([origin.projectId,origin.canvasId,id])
  const active = running.get(key)
  if (active) return active
  const execute = async () => {
    if (initial.result?.type === 'image' && initial.result.url) return initial.result
    if (initial.locked || ['queued','running','recoverable'].includes(initial.status ?? ''))
      throw new Error('本站位图已锁定或已有任务，请等待原任务完成。')
    const pending = shotBlockingPendingOf(initial.meta)
    if (!pending) return generate()
    const resolve = getDesktopBridge()?.capability?.resolvePendingShotBlocking
    if (!resolve) throw new Error('当前桌面版本无法衔接前镜站位图。')
    await resolve(origin.projectId,origin.canvasId,id)
    const staged = read()
    if (!staged || staged.meta?.shotBlockingPending) throw new Error('前镜站位图尚未就绪。')
    if (pending.mode === 'reuse') {
      if (!staged.meta?.shotBlockingReuse || staged.result?.type !== 'image' || !staged.result.url)
        throw new Error('未收到前镜站位图的复用结果。')
      return staged.result
    }
    if (!staged.meta?.blockingBaseImageNodeId || !staged.references?.length) throw new Error('图生图还未取得前镜底图。')
    return generate()
  }
  const work = execute()
  running.set(key,work)
  try { return await work } finally { running.delete(key) }
}
