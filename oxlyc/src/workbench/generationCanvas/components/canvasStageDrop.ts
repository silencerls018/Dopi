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
import { currentImportTarget, importLocalMediaFilesToGenerationCanvas, type CanvasMediaImportOptions } from '../adapters/assetImportAdapter'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { dropKindFromFile } from '../model/nodeAssetDrop'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { layoutCanvasDrafts } from '../store/layoutCanvasDrafts'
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
  mediaImport?: CanvasMediaImportOptions
}

function revealDroppedReferences(ctx: CanvasStageDropContext, ids: string[], copies: (Promise<void> | undefined)[]) {
  const notify = ctx.mediaImport?.onMediaImported
  if (!notify) return
  const target = currentImportTarget()
  void Promise.all(copies).then(() => {
    if (!target.isCurrent()) return
    const successful = ids.filter(id => target.readNode(id)?.status === 'success')
    if (successful.length) notify(successful)
  })
}

function clampNodePos(value: number): number {
  return Math.round(value)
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
  const drafts = documents.map(document => {
    const fileName = String(document.name || '').trim() || 'Markdown'
    const meta = { source: 'markdown-file', ...document.sourceMeta, fileName }
    return {
      kind: 'text' as const, categoryId: options.categoryId,
      title: fileName.replace(/\.(?:md|markdown)$/i, '') || 'Markdown',
      ...linkedMarkdownNodePatch({ meta }, String(document.markdown || '')),
    }
  })
  const positions = layoutCanvasDrafts(drafts, store.nodes, { anchor: options.basePosition, groups: store.groups })
  const nodeIds = drafts.map(({ contentJson, ...draft }, index) => {
    const node = store.addNode({
      ...draft,
      position: positions[index],
      exactPosition: true,
      select: false,
    })
    store.updateNode(node.id, { contentJson })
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
    const nodeKind = kind === 'audio' ? 'audio' : 'asset'
    const anchor = { x: clampNodePos(basePosition.x), y: clampNodePos(basePosition.y) }
    const [position] = layoutCanvasDrafts([{
      kind: nodeKind, categoryId: ctx.activeCategoryId, result: { type: kind, url },
    }], store.nodes, { anchor, groups: store.groups })
    const node = store.addNode({
      kind: nodeKind,
      title: workspaceDrag.name.replace(/\.[^.]+$/, '') || (kind === 'audio' ? '本地音频' : kind === 'video' ? '本地视频' : '本地素材'),
      prompt: '',
      position, exactPosition: true,
      categoryId: ctx.activeCategoryId,
    })
    const result = { id: `workspace-${node.id}-${Date.now()}`, type: kind, url, createdAt: Date.now() }
    const copy = attachDroppedMedia(node, result, { source: 'workspace-file', fileName: workspaceDrag.name,
      workspaceRelativePath: workspaceDrag.relativePath })
    revealDroppedReferences(ctx, [node.id], [copy])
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
    const positions = layoutCanvasDrafts(assetDragItems.map(item => ({
      kind: item.kind === 'audio' ? 'audio' as const : 'asset' as const, categoryId: ctx.activeCategoryId,
      result: { type: item.kind, url: item.renderUrl },
      meta: { visualTag: item.semanticTag, audioTag: item.audioTag },
    })), store.nodes, { anchor: anchoredPosition, groups: store.groups })
    const nodeIds: string[] = []
    const copies = assetDragItems.map((assetDrag, index) => {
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
      nodeIds.push(node.id)
      return attachDroppedMedia(node, result, { ...originMeta,
        ...(assetDrag.semanticTag ? { visualTag: assetDrag.semanticTag } : {}),
        ...(assetDrag.audioTag ? { audioTag: assetDrag.audioTag } : {}) })
    })
    nodeIds.forEach((nodeId, index) => store.selectNode(nodeId, index > 0))
    revealDroppedReferences(ctx, nodeIds, copies)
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
  // Each mixed drop starts at the cursor. Wait for the media batch before planning
  // documents so later rows cannot land on media still being copied.
  const target = currentImportTarget()
  const placement = { basePosition, categoryId: ctx.activeCategoryId }
  void (async () => {
    if (files.length) {
      try {
        const result = await importLocalMediaFilesToGenerationCanvas(files, { ...placement, ...ctx.mediaImport })
        if (!target.isCurrent()) return
        const notes: string[] = []
        if (result.skippedTooLargeCount > 0) notes.push(i18n.t('generationCommon.canvas.importSkippedTooLarge', { count: result.skippedTooLargeCount }))
        if (result.failedCount > 0) notes.push(i18n.t('generationCommon.canvas.importFailed', { count: result.failedCount }))
        if (notes.length) toast(notes.join('；'), result.failedCount > 0 ? 'error' : 'info')
      } catch {
        toast(i18n.t('generationCommon.canvas.importFailed', { count: files.length }), 'error')
      }
    }
    if (markdownFiles.length && target.isCurrent()) {
      await importMarkdownFilesToGenerationCanvas(markdownFiles, placement)
        .catch(() => toast(i18n.t('generationCommon.textDocument.markdownReadFailed'), 'error'))
    }
    if (documents.length && target.isCurrent()) await importScriptFilesToCanvas(documents, { ...placement, select: true })
  })().catch(error => toast(error instanceof Error ? error.message : String(error), 'error'))
}
