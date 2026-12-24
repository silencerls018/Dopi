// 素材池：一处真相源的派生 selector（**不是新 store**）。
// 用 useMemo 把「画布 store 切片」+「项目文件（useWorkspaceFiles，已 limit 500）」合流去重，
// picker / 面板 / @ 引用都读它。去重按 renderUrl，画布优先（保留 nodeId 线索给连边用）。

import React from 'react'
import { assetNameKey, isAssetCategory } from './categorySource'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkspaceFiles } from '../workspace/useWorkspaceFiles'
import {
  canvasNodeToAssetRefs,
  workspaceNodeToAssetRef,
  flattenWorkspaceFiles,
  type AssetRef,
} from './assetTypes'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

export type AssetPool = {
  assets: AssetRef[]
  /** 当前画布节点派生的素材；与项目落盘文件分开保留，避免来源筛选被去重结果污染。 */
  canvasAssets: AssetRef[]
  /** 当前项目落盘文件派生的素材。 */
  projectAssets: AssetRef[]
  loading: boolean
  /** 重新拉取项目文件源（音频上传经项目文件落库，不像画布 store 自动反应，需手动刷新）。 */
  refresh: () => void | Promise<void>
}

export function composeAssetPoolSources(
  canvasAssets: readonly AssetRef[],
  projectAssets: readonly AssetRef[],
): Pick<AssetPool, 'assets' | 'canvasAssets' | 'projectAssets'> {
  const byUrl = new Map<string, AssetRef>()
  for (const asset of canvasAssets) {
    const prior = byUrl.get(asset.renderUrl)
    if (!prior || (asset.kind === 'image' && !asset.isHistoricalResult && isAssetCategory(asset.ownerCategoryId) &&
      !isAssetCategory(prior.ownerCategoryId) && assetNameKey(asset.name) === assetNameKey(prior.name))) {
      byUrl.set(asset.renderUrl, asset)
    }
  }
  for (const asset of projectAssets) {
    if (!byUrl.has(asset.renderUrl)) byUrl.set(asset.renderUrl, asset)
  }
  return {
    assets: Array.from(byUrl.values()),
    canvasAssets: [...canvasAssets],
    projectAssets: [...projectAssets],
  }
}

function sameCanvasAsset(left: AssetRef, right: AssetRef): boolean {
  return (
    left.id === right.id &&
    left.kind === right.kind &&
    left.name === right.name &&
    left.dramaSource?.id === right.dramaSource?.id && left.dramaSource?.displayName === right.dramaSource?.displayName &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.semanticTag === right.semanticTag &&
    left.audioTag === right.audioTag &&
    left.renderUrl === right.renderUrl &&
    left.thumbUrl === right.thumbUrl &&
    left.ownerNodeId === right.ownerNodeId &&
    left.ownerCategoryId === right.ownerCategoryId &&
    left.isHistoricalResult === right.isHistoricalResult &&
    left.ownerResultId === right.ownerResultId
  )
}

/**
 * 节点位置、选中态和生成进度都不属于素材池数据。保持派生数组引用稳定，才能让 Zustand
 * selector 在这些高频更新时直接跳过素材栏重渲染。
 */
// Store nodes/results are immutable (Immer). Weak keys release old projects and
// undo snapshots naturally, and invalidate on every real node change.
const assetsByNode = new WeakMap<GenerationCanvasNode, AssetRef[]>()
const assetsByNodes = new WeakMap<readonly GenerationCanvasNode[], AssetRef[]>()

export function deriveStableCanvasAssets(
  nodes: readonly GenerationCanvasNode[],
  previous: readonly AssetRef[],
): AssetRef[] {
  let next = assetsByNodes.get(nodes)
  if (next === previous) return next as AssetRef[]
  if (!next) {
    next = []
    for (const node of nodes) {
      let assets = assetsByNode.get(node)
      if (!assets) {
        assets = canvasNodeToAssetRefs(node)
        assetsByNode.set(node, assets)
      }
      for (const asset of assets) next.push(asset)
    }
  }
  if (next.length === previous.length && next.every((asset, index) => sameCanvasAsset(asset, previous[index]))) {
    assetsByNodes.set(nodes, previous as AssetRef[])
    return previous as AssetRef[]
  }
  assetsByNodes.set(nodes, next)
  return next
}

let cachedCanvasAssets: AssetRef[] = []

export function selectCanvasAssets(state: { nodes: GenerationCanvasNode[] }): AssetRef[] {
  cachedCanvasAssets = deriveStableCanvasAssets(state.nodes, cachedCanvasAssets)
  return cachedCanvasAssets
}

export function useAssetPool(projectId: string | null): AssetPool {
  const canvasAssets = useGenerationCanvasStore(selectCanvasAssets)
  const names = useProjectCanvasStore(s => s.projectId === projectId ? s.audioAssetNames : undefined)
  const { items, loading, refresh } = useWorkspaceFiles(projectId)

  return React.useMemo<AssetPool>(() => {
    const projectAssets: AssetRef[] = []
    if (projectId) {
      for (const file of flattenWorkspaceFiles(items)) {
        const ref = workspaceNodeToAssetRef(file, projectId)
        if (ref) projectAssets.push(ref.kind === 'audio' && names?.[ref.renderUrl] ? { ...ref, name: names[ref.renderUrl] } : ref)
      }
    }

    return { ...composeAssetPoolSources(canvasAssets, projectAssets), loading, refresh }
  }, [canvasAssets, items, projectId, names, loading, refresh])
}
