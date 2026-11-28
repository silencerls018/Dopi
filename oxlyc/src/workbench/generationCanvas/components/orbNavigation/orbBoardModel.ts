import type { AssetRef } from '../../../assets/assetTypes'
import { groupOrbAssets } from './orbGalleryModel'
import type { OrbView } from './orbPreferences'
import { AUDIO_NODE_SIZE } from '../../../../media/audioLayout'

export type BoardPoint = { x: number; y: number }
export type OrbBoardState = { zoom: number; offset: BoardPoint; positions: Record<string, BoardPoint> }
export const ORB_NODE_WIDTH = 240
export const ORB_NODE_HEIGHT = 208
export function orbNodeSize(asset: Pick<AssetRef, 'kind'>) {
  return asset.kind === 'audio' ? AUDIO_NODE_SIZE : { width: ORB_NODE_WIDTH, height: ORB_NODE_HEIGHT }
}
export const INITIAL_ORB_BOARD: OrbBoardState = { zoom: .85, offset: { x: 148, y: 176 }, positions: {} }
const validPoint = (p: unknown): p is BoardPoint => Boolean(p && typeof p === 'object' &&
  Number.isFinite((p as BoardPoint).x) && Number.isFinite((p as BoardPoint).y))
export function normalizeOrbBoard(value: unknown): OrbBoardState {
  const raw = value && typeof value === 'object' ? value as Partial<OrbBoardState> : {}
  return { zoom: typeof raw.zoom === 'number' && Number.isFinite(raw.zoom) ? Math.max(.12, Math.min(3, raw.zoom)) : INITIAL_ORB_BOARD.zoom,
    offset: validPoint(raw.offset) ? { ...raw.offset } : { ...INITIAL_ORB_BOARD.offset },
    positions: Object.fromEntries(Object.entries(raw.positions || {}).filter(([, p]) => validPoint(p))) }
}
export function orbBoardKey(projectId: string, view: Exclude<OrbView, 'all'>, filter: string = 'all'): string {
  return `oxlyc.canvas-orb-board.v1:${JSON.stringify(filter === 'all' ? [projectId, view] : [projectId, view, filter])}`
}
export function layoutOrbBoard(assets: AssetRef[], view: Exclude<OrbView, 'all'>, positions: OrbBoardState['positions']) {
  let y = 0
  const nodes: { asset: AssetRef; position: BoardPoint; width: number; height: number }[] = []
  const headings: { label: string; key: string; y: number }[] = []
  for (const group of groupOrbAssets(assets, view)) {
    if (!group.assets.length) continue
    const headingHeight = group.label ? 40 : 0
    if (group.label) headings.push({ label: `${group.label} · ${group.assets.length}`, key: group.key, y })
    let x = 0, rowY = y + headingHeight, rowHeight = 0
    for (const asset of group.assets) {
      const size = orbNodeSize(asset)
      if (x && x + size.width > 1640) { x = 0; rowY += rowHeight + 32; rowHeight = 0 }
      nodes.push({ asset, ...size, position: positions[asset.id] || { x, y: rowY } })
      x += size.width + 40; rowHeight = Math.max(rowHeight, size.height)
    }
    y = rowY + rowHeight + 68
  }
  return { nodes, headings }
}
export function zoomOrbBoard(state: OrbBoardState, zoom: number, point: BoardPoint): OrbBoardState {
  const next = Math.max(.12, Math.min(3, zoom)), ratio = next / state.zoom
  return { ...state, zoom: next, offset: { x: point.x - (point.x - state.offset.x) * ratio, y: point.y - (point.y - state.offset.y) * ratio } }
}
export function orbNodeInView(position: BoardPoint, state: OrbBoardState, size: { width: number; height: number }, nodeSize = { width: ORB_NODE_WIDTH, height: ORB_NODE_HEIGHT }): boolean {
  const x = position.x * state.zoom + state.offset.x, y = position.y * state.zoom + state.offset.y
  return x < size.width + 240 && y < size.height + 240 && x + nodeSize.width * state.zoom > -240 && y + nodeSize.height * state.zoom > -240
}
