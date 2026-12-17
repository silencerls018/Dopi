// 画布 stage 的拖入收口：三种来源 → 建 asset 节点。
//   1) 项目文件树（oxlyc-local 引用）  2) 素材库（已托管 renderUrl）  3) OS 原始文件（复制+上传）
// 从 GenerationCanvas 抽出，保持组件壳瘦身（R9）。

import type { DragEvent } from 'react'
import {
  WORKSPACE_FILE_DRAG_MIME,
  buildWorkspaceFileUrl,
  parseWorkspaceFileDrag,
} from '../../explorer/workspaceFileDrag'
import {
  ASSET_LIBRARY_DRAG_MIME,
  parseAssetLibraryDragItems,
  type AssetLibraryDragPayload,
} from '../../assets/assetLibraryDrag'
import { attachDroppedMedia } from '../adapters/attachDroppedMedia'
import { getDesktopBridge } from '../../../desktop/bridge'
import { currentImportTarget, importLocalMediaFilesToGenerationCanvas } from '../adapters/assetImportAdapter'
import { getGenerationNodeDefaultSize, getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { dropKindFromFile } from '../model/nodeAssetDrop'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { positionInsertionBatch } from '../store/positionInsertionBatch'
import { toast } from '../../../ui/toast'
import i18n from '../../../i18n'
import { linkedMarkdownNodePatch } from '../model/linkedMarkdownPrompts'
import { hostedAssetUrl, importWorkbenchLocalAssetFile } from '../../api/assetUploadApi'
import { categoryAllowsCreation, categoryImportRestrictionKey } from '../model/categoryCreationPolicy'
import { isScriptCanvasFile } from '../model/scriptDocument'
import { getProjectScriptFile, importScriptFilesToCanvas } from './canvasScriptDrop'

export type CanvasStageDropContext = {
  readOnly: boolean
  offset: { x: number; y: number }
  zoom: number
  activeCategoryId?: string
}

function clampNodePos(value: number): number {
  return Math.round(value)
}

function layoutColumns(count: number): number {
  if (count <= 1) return 1
  return Math.min(4, Math.ceil(Math.sqrt(count)))
}

export function layoutDocumentDropPositions(
  basePosition: { x: number; y: number },
  count: number,
): Array<{ x: number; y: number }> {
  if (count <= 0) return []
  const columns = layoutColumns(count)
  const footprint = getGenerationNodeFootprintSize('asset')
  const cellWidth = footprint.width + 36
  const cellHeight = footprint.height + 36
  return Array.from({ length: count }, (_, index) => ({
    x: clampNodePos(basePosition.x + (index % columns) * cellWidth),
    y: clampNodePos(basePosition.y + Math.floor(index / columns) * cellHeight),
  }))
}

export function resolveAssetLibraryDropPosition(
  cursorPosition: { x: number; y: number },
  dragAnchor?: AssetLibraryDragPayload['dragAnchor'],
  nodeKind: 'asset' | 'audio' = 'asset',
): { x: number; y: number } {
  if (!dragAnchor) return cursorPosition
  const size = getGenerationNodeDefaultSize(nodeKind)
  return {
    x: cursorPosition.x - size.width * dragAnchor.xRatio,
    y: cursorPosition.y - size.height * dragAnchor.yRatio,
  }
}

export function layoutAssetLibraryDropPositions(
  basePosition: { x: number; y: number },
  items: readonly AssetLibraryDragPayload[],
): Array<{ x: number; y: number }> {
  if (!items.length) return []
  const columns = layoutColumns(items.length)
  const footprints = items.map((item) => getGenerationNodeFootprintSize(item.kind === 'audio' ? 'audio' : 'asset'))
  const cellWidth = Math.max(...footprints.map((size) => size.width)) + 36
  const cellHeight = Math.max(...footprints.map((size) => size.height)) + 36
  return items.map((_, index) => ({
    x: clampNodePos(basePosition.x + (index % columns) * cellWidth),
    y: clampNodePos(basePosition.y + Math.floor(index / columns) * cellHeight),
  }))
}

export function isMarkdownCanvasFile(file: { name?: string; type?: string; kind?: string }): boolean {
  const name = String(file.name || '').trim().toLowerCase()
  return file.type === 'text/markdown' ||
    (file.kind === 'text' && /\.(?:md|markdown)$/.test(name)) ||
    /\.(?:md|markdown)$/.test(name)
}

type MarkdownCanvasDocument = {
  name: string
  markdown: string
  sourceMeta?: Record<string, unknown>
}

export function importMarkdownDocumentsToGenerationCanvas(
  documents: readonly MarkdownCanvasDocument[],
  options: { basePosition: { x: number; y: number }; categoryId?: string },
): string[] {
  if (!documents.length) return []
  const store = useGenerationCanvasStore.getState()
  const positions = positionInsertionBatch(layoutDocumentDropPositions(options.basePosition, documents.length)
    .map(position => ({ kind: 'text' as const, position, categoryId: options.categoryId })), store.nodes).map(node => node.position)
  const nodeIds = documents.map((document, index) => {
    const markdown = String(document.markdown || '')
    const fileName = String(document.name || '').trim() || 'Markdown'
    const node = store.addNode({
      kind: 'text',
      title: fileName.replace(/\.(?:md|markdown)$/i, '') || 'Markdown',
      prompt: markdown,
      position: positions[index],
      categoryId: options.categoryId,
      exactPosition: true,
      select: false,
      meta: {
        source: 'markdown-file',
        fileName,
        ...(document.sourceMeta || {}),
      },
    })
    const linkUrl = typeof document.sourceMeta?.markdownLinkUrl === 'string' ? document.sourceMeta.markdownLinkUrl : undefined
    const workspaceRelativePath = typeof document.sourceMeta?.workspaceRelativePath === 'string'
      ? document.sourceMeta.workspaceRelativePath
      : undefined
    store.updateNode(node.id, linkedMarkdownNodePatch(node, markdown, {
      url: linkUrl,
      fileName,
      workspaceRelativePath,
    }))
    return node.id
  })
  nodeIds.forEach((nodeId, index) => store.selectNode(nodeId, index > 0))
  return nodeIds
}

export async function importMarkdownFilesToGenerationCanvas(
  files: readonly File[],
  options: { basePosition: { x: number; y: number }; categoryId?: string },
): Promise<string[]> {
  const target = currentImportTarget()
  const documents = await Promise.all(files.filter(isMarkdownCanvasFile).map(async (file) => {
    const [markdown, hosted] = await Promise.all([
      file.text(),
      importWorkbenchLocalAssetFile(file, file.name, { projectId: target.projectId }),
    ])
    return {
      name: hostedAssetUrl(hosted).includes('/.oxlyc/media/') ? hosted.name : file.name,
      markdown,
      sourceMeta: {
        source: 'project-asset',
        markdownLinkUrl: hostedAssetUrl(hosted),
      },
    }
  }))
  return target.isCurrent() ? importMarkdownDocumentsToGenerationCanvas(documents, options) : []
}

export function handleCanvasStageDrop(event: DragEvent<HTMLDivElement>, ctx: CanvasStageDropContext): void {
  if (ctx.readOnly) return
  const rect = event.currentTarget.getBoundingClientRect()
  const basePosition = {
    x: (event.clientX - rect.left - ctx.offset.x) / ctx.zoom,
    y: (event.clientY - rect.top - ctx.offset.y) / ctx.zoom,
  }

  // 1) 项目文件树拖入：Markdown 读取为可编辑文档；媒体继续直接引用 oxlyc-local URL。
  const workspaceDrag = parseWorkspaceFileDrag(event.dataTransfer.getData(WORKSPACE_FILE_DRAG_MIME))
  if (workspaceDrag) {
    event.preventDefault()
    event.stopPropagation()
    const isDocument = isScriptCanvasFile(workspaceDrag)
    if (!categoryAllowsCreation(ctx.activeCategoryId, isDocument ? 'text' : workspaceDrag.kind)) {
      toast(i18n.t(categoryImportRestrictionKey(ctx.activeCategoryId)), 'info')
      return
    }
    if (isMarkdownCanvasFile(workspaceDrag)) {
      const url = buildWorkspaceFileUrl(workspaceDrag.projectId, workspaceDrag.relativePath)
      const target = currentImportTarget()
      void (async () => {
        const saved = target.projectId ? await getDesktopBridge()?.assets?.importRemoteUrl({
          projectId: target.projectId, url, fileName: workspaceDrag.name, kind: 'upload', copyToProject: true,
        }) : undefined
        const link = typeof saved?.data.url === 'string' ? saved.data.url : url
        const response = await fetch(link)
        if (!response.ok) throw new Error(`Markdown read failed: ${response.status}`)
        const markdown = await response.text()
        if (!target.isCurrent()) return
        importMarkdownDocumentsToGenerationCanvas([{
          name: link.includes('/.oxlyc/media/') && saved?.name ? saved.name : workspaceDrag.name,
          markdown,
          sourceMeta: { source: 'workspace-file', workspaceRelativePath: saved?.data.relativePath || workspaceDrag.relativePath, markdownLinkUrl: link },
        }], { basePosition, categoryId: ctx.activeCategoryId })
      })().catch(() => toast(i18n.t('generationCommon.textDocument.markdownReadFailed'), 'error'))
      return
    }
    if (isDocument) {
      const target = currentImportTarget()
      const url = buildWorkspaceFileUrl(workspaceDrag.projectId, workspaceDrag.relativePath)
      void getProjectScriptFile(url, workspaceDrag.name).then(file => {
        if (target.isCurrent()) return importScriptFilesToCanvas([file], { basePosition, categoryId: ctx.activeCategoryId, select: true })
      }).catch(error => toast(error instanceof Error ? error.message : String(error), 'error'))
      return
    }
    if (workspaceDrag.kind === 'text') {
      toast(i18n.t('generationCommon.canvas.noImportableAssets'), 'info')
      return
    }
    const kind: 'image' | 'video' | 'audio' = workspaceDrag.kind === 'audio'
      ? 'audio'
      : workspaceDrag.kind === 'video'
        ? 'video'
        : 'image'
    const url = buildWorkspaceFileUrl(workspaceDrag.projectId, workspaceDrag.relativePath)
    const store = useGenerationCanvasStore.getState()
    const node = store.addNode({
      kind: kind === 'audio' ? 'audio' : 'asset',
      title: workspaceDrag.name.replace(/\.[^.]+$/, '') || (kind === 'audio' ? '本地音频' : kind === 'video' ? '本地视频' : '本地素材'),
      prompt: '',
      position: { x: clampNodePos(basePosition.x), y: clampNodePos(basePosition.y) },
      categoryId: ctx.activeCategoryId,
    })
    const result = { id: `workspace-${node.id}-${Date.now()}`, type: kind, url, createdAt: Date.now() }
    attachDroppedMedia(node, result, { source: 'workspace-file', fileName: workspaceDrag.name,
      workspaceRelativePath: workspaceDrag.relativePath })
    return
  }

  // 2) 素材库拖入：素材已在池里（画布产出/项目文件），直接引用 renderUrl 建对应媒体节点。
  const draggedAssets = parseAssetLibraryDragItems(event.dataTransfer.getData(ASSET_LIBRARY_DRAG_MIME))
  if (draggedAssets.length) {
    event.preventDefault()
    event.stopPropagation()
    const assetDragItems = draggedAssets.filter((asset) => categoryAllowsCreation(ctx.activeCategoryId, asset.kind))
    if (assetDragItems.length !== draggedAssets.length) toast(i18n.t(categoryImportRestrictionKey(ctx.activeCategoryId)), 'info')
    if (!assetDragItems.length) return
    const store = useGenerationCanvasStore.getState()
    const anchoredItem = assetDragItems.find((asset) => asset.dragAnchor)
    const anchoredPosition = resolveAssetLibraryDropPosition(
      basePosition,
      anchoredItem?.dragAnchor,
      anchoredItem?.kind === 'audio' ? 'audio' : 'asset',
    )
    const positions = positionInsertionBatch(layoutAssetLibraryDropPositions(anchoredPosition, assetDragItems)
      .map((position, index) => ({ kind: assetDragItems[index].kind === 'audio' ? 'audio' as const : 'asset' as const,
        position, categoryId: ctx.activeCategoryId })), store.nodes).map(node => node.position)
    const nodeIds: string[] = []
    assetDragItems.forEach((assetDrag, index) => {
      const nodeKind = assetDrag.kind === 'audio' ? 'audio' : 'asset'
      const node = store.addNode({
        kind: nodeKind,
        title: assetDrag.name.replace(/\.[^.]+$/, '') || (assetDrag.kind === 'audio' ? '音频' : assetDrag.kind === 'video' ? '参考视频' : '参考图片'),
        prompt: '',
        position: positions[index],
        categoryId: ctx.activeCategoryId,
        exactPosition: true,
        select: false,
      })
      const result = {
        id: `asset-ref-${node.id}-${Date.now()}`,
        type: assetDrag.kind,
        url: assetDrag.renderUrl,
        createdAt: Date.now(),
      }
      const originMeta =
        assetDrag.origin.source === 'project'
          ? { source: 'workspace-file', fileName: assetDrag.name, workspaceRelativePath: assetDrag.origin.relativePath }
          : { source: 'asset-library', fileName: assetDrag.name, referencedNodeId: assetDrag.origin.nodeId }
      attachDroppedMedia(node, result, { ...originMeta,
        ...(assetDrag.semanticTag ? { visualTag: assetDrag.semanticTag } : {}),
        ...(assetDrag.audioTag ? { audioTag: assetDrag.audioTag } : {}) })
      nodeIds.push(node.id)
    })
    nodeIds.forEach((nodeId, index) => store.selectNode(nodeId, index > 0))
    return
  }

  // 3) OS 文件拖入：Markdown 保留原可编辑节点，其他文档托管原件，媒体沿用原导入流程。
  const droppedFiles = Array.from(event.dataTransfer.files || [])
  const allowedFiles = droppedFiles.filter((file) => categoryAllowsCreation(ctx.activeCategoryId,
    isMarkdownCanvasFile(file) || isScriptCanvasFile(file) ? 'text' : dropKindFromFile(file)))
  if (allowedFiles.length !== droppedFiles.length) {
    event.preventDefault()
    event.stopPropagation()
    toast(i18n.t(categoryImportRestrictionKey(ctx.activeCategoryId)), 'info')
  }
  const markdownFiles = allowedFiles.filter(isMarkdownCanvasFile)
  const documents = allowedFiles.filter(file => !isMarkdownCanvasFile(file) && isScriptCanvasFile(file))
  const files = allowedFiles.filter((file) => {
    if (isMarkdownCanvasFile(file) || isScriptCanvasFile(file)) return false
    const kind = dropKindFromFile(file)
    return kind === 'image' || kind === 'video' || kind === 'audio'
  })
  if (!files.length && !markdownFiles.length && !documents.length) return
  event.preventDefault()
  event.stopPropagation()
  const markdownBasePosition = files.length
    ? { x: basePosition.x, y: basePosition.y + getGenerationNodeFootprintSize('asset').height + 36 }
    : basePosition
  if (markdownFiles.length) {
    void importMarkdownFilesToGenerationCanvas(markdownFiles, {
      basePosition: markdownBasePosition,
      categoryId: ctx.activeCategoryId,
    }).catch(() => toast(i18n.t('generationCommon.textDocument.markdownReadFailed'), 'error'))
  }
  if (documents.length) {
    const rows = Math.ceil(markdownFiles.length / layoutColumns(markdownFiles.length))
    void importScriptFilesToCanvas(documents, {
      basePosition: { x: markdownBasePosition.x, y: markdownBasePosition.y + rows * (getGenerationNodeFootprintSize('asset').height + 36) },
      categoryId: ctx.activeCategoryId,
      select: true,
    })
  }
  if (!files.length) return
  void importLocalMediaFilesToGenerationCanvas(files, { basePosition, categoryId: ctx.activeCategoryId })
    .then((result) => {
      // Aggregate file-size and import failures so skipped or failed files are visible.
      const notes: string[] = []
      if (result.skippedTooLargeCount > 0) notes.push(`${result.skippedTooLargeCount} 个文件过大`)
      if (result.failedCount > 0) notes.push(`${result.failedCount} 个导入失败`)
      if (notes.length) toast(notes.join('；'), result.failedCount > 0 ? 'error' : 'info')
    })
    .catch(() => {})
}
