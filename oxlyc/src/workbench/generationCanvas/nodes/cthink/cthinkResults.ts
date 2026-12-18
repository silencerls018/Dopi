import type { TFunction } from 'i18next'
import type { SimpaiBridge } from '../../../../desktop/simpaiBridgeTypes'
import type { GenerationNodeResult } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { canvasDraftAnchor, layoutCanvasDrafts } from '../../store/layoutCanvasDrafts'
import { outputPaths, resultKindFromPath } from './cthinkStudioModel'
import type { CThinkRun } from './cthinkRun'

type AssetDto = { id?: string; data?: { url?: string } }

export async function importCThinkResults(
  bridge: Pick<SimpaiBridge, 'importOutput'>,
  nodeId: string,
  run: CThinkRun,
  record: Record<string, unknown>,
  isCurrent: () => boolean,
  t: TFunction,
) {
  const validOwner = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return true
    if (Array.isArray(value)) return value.every(validOwner)
    const asset = value as Record<string, unknown>
    return (asset.project_id == null || asset.project_id === `oxlyc-${run.projectId}`)
      && (asset.node_id == null || asset.node_id === nodeId)
  }
  if ((record.placeholder_node_id != null && record.placeholder_node_id !== nodeId)
    || !validOwner(record) || !validOwner(record.assets) || !validOwner(record.asset)) {
    throw new Error(t('generationCommon.cthinkPoll.mismatched'))
  }
  const filePaths = outputPaths(record)
  if (!filePaths.length) throw new Error(t('generationCommon.cthinkPoll.noOutputs'))
  const existing = useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
  const prior = [existing?.result, ...(existing?.history || [])].find(result => result?.taskId === run.runId)
  if (prior) return [prior, ...(prior.batchResults || [])]

  const importedResults: GenerationNodeResult[] = []
  for (const [index, path] of filePaths.entries()) {
    if (!isCurrent()) return null
    const imported = (await bridge.importOutput({ projectId: run.projectId, path, kind: 'generated' })) as AssetDto
    if (!isCurrent()) return null
    const url = String(imported?.data?.url || '')
    if (!url) throw new Error(t('generationCommon.cthinkPoll.importFailed', { number: index + 1 }))
    const type = resultKindFromPath(path, run.engineType)
    importedResults.push({
      id: `simpai-${Date.now()}-${index}`,
      type, url, assetId: imported.id, model: run.modelLabel, taskId: run.runId,
      taskKind: type, createdAt: Date.now() + index, provenance: run.provenance,
    })
  }
  // Add the whole batch only after all files are available. Position it
  // against the live canvas in case the user moved the source while waiting.
  const { nodes, groups, addNode, addNodeResult } = useGenerationCanvasStore.getState()
  const node = nodes.find(item => item.id === nodeId)
  if (!node || !isCurrent()) return null
  const [primary, ...batchResults] = importedResults
  const existingIndices = nodes.filter((candidate) => candidate.meta?.cthinkParentId === node.id)
    .map((candidate) => Number(candidate.meta?.cthinkResultIndex))
    .filter(Number.isFinite)
  const existingCount = existingIndices.length ? Math.max(...existingIndices) + 1 : 0
  const drafts = importedResults.map((result, index) => ({
    kind: 'asset' as const, result,
    size: { width: 300, height: 220 }, categoryId: node.categoryId,
    title: `${run.modelLabel} ${existingCount + index + 1}`,
    meta: { cthinkParentId: node.id, cthinkResultIndex: existingCount + index },
  }))
  const positions = layoutCanvasDrafts(drafts, nodes, { anchor: canvasDraftAnchor(node), groups })
  addNodeResult(node.id, { ...primary, batchResults })
  drafts.forEach(({ result, ...input }, index) => {
    const created = addNode({ ...input, position: positions[index], exactPosition: true, select: false })
    addNodeResult(created.id, result)
  })
  return importedResults
}
