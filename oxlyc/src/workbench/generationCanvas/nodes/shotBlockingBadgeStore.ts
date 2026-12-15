import { create } from 'zustand'
import type { BlockingEndpointUsage } from '../../../../electron/shared/blockingShot'
import type { SceneBlockingSnapshot } from '../../../../electron/shared/sceneBlocking'

export type ShotBlockingBadge = { opening: string; closing: string; detail: string; action?: string }
type CanvasBadges = ReadonlyMap<string, ShotBlockingBadge | null>
type BadgeState = { projectId: string; canvases: ReadonlyMap<string, CanvasBadges> }

// Derived display data only. The scene file and the runner remain the authority for generation.
export const useShotBlockingBadges = create<BadgeState>(() => ({ projectId: '', canvases: new Map() }))

export function publishShotBlockingBadges(projectId: string, canvasId: string, badges: Map<string, ShotBlockingBadge | null>) {
  const state = useShotBlockingBadges.getState()
  const existing = state.projectId === projectId ? state.canvases : undefined
  const previous = existing?.get(canvasId)
  let changed = previous?.size !== badges.size
  for (const [id, badge] of badges) {
    const old = previous?.get(id)
    if (badge && old && badge.opening === old.opening && badge.closing === old.closing && badge.detail === old.detail && badge.action === old.action) badges.set(id, old)
    else if (badge !== old) changed = true
  }
  if (changed) useShotBlockingBadges.setState({ projectId, canvases: new Map(existing).set(canvasId, badges) })
}

export function clearShotBlockingBadges(projectId: string, canvasId?: string) {
  const state = useShotBlockingBadges.getState()
  if (state.projectId !== projectId) return
  if (!canvasId) {
    useShotBlockingBadges.setState({ projectId: '', canvases: new Map() })
  } else if (state.canvases.has(canvasId)) {
    const canvases = new Map(state.canvases)
    canvases.delete(canvasId)
    useShotBlockingBadges.setState({ canvases })
  }
}

function endpointLabel(endpoint: BlockingEndpointUsage, snapshot: SceneBlockingSnapshot) {
  if (endpoint.unavailable) return '待核对'
  if (endpoint.omitted) {
    if (endpoint.source === 'previous') return '接上镜·无站位'
    if (endpoint.source === 'start') return '同开场·无站位'
    return '不用站位'
  }
  const slot = endpoint.slot
  const board = slot && slot + ((slot === 'A' ? snapshot.readyA : snapshot.readyB) ? '图' : '站位')
  if (endpoint.source === 'previous') return '接上镜' + (board ? '·' + board : '')
  if (endpoint.source === 'start') return '同开场'
  if (board) return board
  if (!endpoint.text) return '待定'
  return { board: '站位图', script: '剧本', timing: '末段分镜', shot: '自定义', scene: '整场', none: '待定', omitted: '不用站位' }[endpoint.source]
}

export function shotBlockingBadge(start: BlockingEndpointUsage, end: BlockingEndpointUsage, snapshot: SceneBlockingSnapshot): ShotBlockingBadge {
  if (snapshot.sourceIssue) return { opening: '', closing: '', action: '核对站位', detail: snapshot.sourceIssue }
  if (snapshot.canvasUnlinked || !snapshot.sceneId && !start.text && !end.text)
    return { opening: '', closing: '', action: '关联剧本场次', detail: '选择这张画布对应的剧本场次，就能给视频节点分配站位。' }
  const opening = endpointLabel(start, snapshot)
  const closing = endpointLabel(end, snapshot)
  const detail = (endpoint: BlockingEndpointUsage, label: string) => endpoint.unavailable
    ? endpoint.reason === 'not-adjacent' ? '镜序已改变，点此重新选择衔接' : '所选来源尚无站位，点此查看'
    : label + (endpoint.text ? ' · ' + endpoint.text : '')
  return { opening, closing, detail: '开场　' + detail(start, opening) + '\n结尾　' + detail(end, closing) }
}
