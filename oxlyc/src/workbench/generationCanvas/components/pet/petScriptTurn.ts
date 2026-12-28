import { useLayoutEffect, useRef } from 'react'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../../electron/shared/assetPromptRewriteTool'
import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from '../../../../../electron/shared/dramaAnalysisTool'
import { canvasAttachmentInScope, isCanvasPromptDocument } from '../../../../../electron/shared/canvasAttachments'
import type { WorkbenchAiMessage } from '../../../ai/workbenchAiTypes'

export type PetScriptTurn = {
  projectId: string; canvasId: string; id: string; busy: boolean; fresh?: boolean
  nodeId?: string; url?: string; taskId?: string; receipt?: string; rewrite?: string; fromWire?: true
}

/** Never infer task IDs or progress from the model's answer. A later turn can
 * inherit an icon only via the same confirmed task or an explicit choice. */
export function scriptTurn(messages: readonly WorkbenchAiMessage[], start: number, projectId: string, canvasId: string, busy: boolean): PetScriptTurn | undefined {
  const user = messages[start]
  if (user?.role !== 'user') return
  let taskId: string | undefined, rewrite: string | undefined, receipt: string | undefined
  for (let i = start + 1; i < messages.length; i++) {
    const row = messages[i]
    if (row.role !== 'assistant' || row.status === 'cancelled' || row.status === 'error') continue
    for (const item of row.canvasActivity ?? []) {
      if (item.toolName === DRAMA_ANALYSIS_TOOL && item.status === 'done' && isDramaTaskId(item.dramaTaskId)) {
        taskId = item.dramaTaskId
        receipt = item.id
      } else if (item.toolName === ASSET_PROMPT_REWRITE_TOOL && (item.status === 'running' || item.status === 'done')) {
        rewrite = row.id
        if (item.status === 'done' && item.promptPreview) receipt = item.id
      }
    }
  }
  let source = user
  if (!user.attachments?.length && (taskId || user.canvasChoice)) {
    let matched = false
    for (let i = start - 1; i >= 0; i--) {
      const row = messages[i]
      if (row.role === 'assistant' && (row.id === user.canvasChoice?.messageId || taskId && row.canvasActivity?.some(
        a => a.toolName === DRAMA_ANALYSIS_TOOL && a.status === 'done' && a.dramaTaskId === taskId))) matched = true
      if (matched && row.role === 'user') {
        if (row.attachments?.length) { source = row; break }
        matched = false
      }
    }
  }
  const files = source.attachments?.filter(file => file.status === 'ready' && isCanvasPromptDocument(file)) ?? []
  const file = files.length === 1 ? files[0] : undefined
  if (file?.source && (!file.url || !canvasAttachmentInScope({ ...file, url: file.url }, projectId, canvasId))) return
  const nodeId = file?.source?.nodeId
  if (!nodeId && !taskId && !rewrite) return
  return { id: user.id, projectId, canvasId, nodeId, url: file?.url, taskId, busy, receipt, rewrite: taskId ? undefined : rewrite,
    ...(file?.fromWire && { fromWire: true }), fresh: source === user && !user.canvasChoice }
}

export function usePetScriptTurn(turn: PetScriptTurn | undefined, notify?: (turn?: PetScriptTurn) => void) {
  const { id, projectId, canvasId, nodeId, url, taskId, receipt, rewrite, busy, fresh, fromWire } = turn ?? {}
  const live = useRef<{ key: string; fresh: boolean }>(undefined)
  useLayoutEffect(() => {
    if (!id || !projectId || !canvasId) { live.current = undefined; notify?.(); return }
    const key = JSON.stringify([projectId, canvasId, id])
    if (live.current?.key !== key) {
      // A shared conversation can reopen on another canvas. Only a turn
      // observed running here is allowed to present a final tray.
      if (!busy) { live.current = undefined; notify?.(); return }
      live.current = { key, fresh: !!fresh && !receipt }
    }
    notify?.({ id, projectId, canvasId, nodeId, url, taskId, receipt, rewrite, busy: !!busy, fresh: live.current.fresh, fromWire })
  }, [notify, id, projectId, canvasId, nodeId, url, taskId, receipt, rewrite, busy, fresh, fromWire])
}
