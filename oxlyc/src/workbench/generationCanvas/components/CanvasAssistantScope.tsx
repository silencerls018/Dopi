import React from 'react'
import { IconLayoutBoard } from '@tabler/icons-react'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { CanvasAssistantTurn } from '../agent/canvasAssistantTurn'
import { isCrossCanvasNodeReceipt } from '../agent/canvasChatReferences'
import { conversationScope } from '../agent/canvasConversationScope'
import { turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import { recallRequest } from '../agent/canvasChatRecall'
import { conversationContext } from '../agent/directCanvasHistory'
import './canvasAssistantScope.css'

type Props = {
  projectId: string
  canvasId: string
  directVendorKey?: string
  messages: readonly WorkbenchAiMessage[]
  turn: CanvasAssistantTurn | null
  subscribe: (onChange: () => void) => () => void
  getDraft: () => string
  fresh: boolean
  linked: boolean
  en: boolean
}

function lastRequest(messages: readonly WorkbenchAiMessage[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i]
  }
}

function receiptCanvas(reply: WorkbenchAiMessage | undefined, projectId: string) {
  if (reply?.role !== 'assistant') return
  for (const item of (reply.canvasActivity ?? []).slice().reverse()) {
    const receipt = item.references?.find(ref => ref.projectId === projectId && isCrossCanvasNodeReceipt(item, ref))
    if (receipt) return receipt.canvasId
  }
}

/** This small view listens to drafts independently so typing never redraws the chat history. */
export function CanvasAssistantScope({ projectId, canvasId, directVendorKey, messages, turn, subscribe, getDraft, linked, fresh, en }: Props) {
  const current = useProjectCanvasStore(s => s.canvases.find(c => c.id === canvasId)?.name)
  const previousCanvasId = useProjectCanvasStore(s => s.previousCanvasId)
  const previous = useProjectCanvasStore(s => s.canvases.find(c => c.id === previousCanvasId)?.name)
  const empty = useGenerationCanvasStore(s => !s.nodes.length)
  const selected = useGenerationCanvasStore(s => !!s.selectedNodeIds.length)
  const draft = React.useSyncExternalStore(subscribe, getDraft).trim()
  const next = React.useMemo(() => draft && !turn ? conversationScope({
    text: draft, canvasId, previousCanvasId, history: conversationContext(messages, draft, directVendorKey), hasSelection: linked || selected, linked, fresh,
  }) : undefined, [draft, turn, canvasId, previousCanvasId, messages, linked, selected, fresh, directVendorKey])
  const user = lastRequest(messages)
  const last = user?.canvasRequest
  const serviceChanged = !turn && directVendorKey && user && last?.directVendorKey !== directVendorKey
  const reply = messages.at(-1)
  const showLast = !turn && !next && !serviceChanged && last && last.canvasId === canvasId
  const chat = turn ? turn.assetFeedback === 'independent' || turn.assetFeedback === 'history'
    : next ? !!next.independent || !fresh && recallRequest(draft)
      : showLast && (last.independent || !user?.attachments?.length && recallRequest(user?.content ?? ''))
  const receipt = (showLast || turn && reply?.status === 'pending') && receiptCanvas(reply, projectId)
  const targetId = receipt || (turn ? turn.operationCanvasId ?? turn.canvasId : next ? next.operationCanvasId ?? canvasId
    : showLast ? last.operationCanvasId ?? last.canvasId : undefined)
  const target = useProjectCanvasStore(s => s.canvases.find(c => c.id === targetId)?.name)
  if (!current) return null
  const unknown = !turn && next?.notice
  const mode = unknown ? 'missing' : chat ? 'independent' : !targetId ? 'idle' : !target ? 'missing'
    : targetId === canvasId ? 'current' : targetId === previousCanvasId ? 'previous' : 'other'
  const first = !messages.some(m => m.role === 'user' && m.canvasRequest?.canvasId === canvasId)
  const labels = en
    ? { idle: first ? 'No context' : '', current: 'Current canvas', previous: 'Previous canvas', independent: 'Chat only', other: target, missing: 'Check target' }
    : { idle: first ? '暂无上文' : '', current: '操作当前画布', previous: '操作上一张', independent: '独立任务', other: '操作 ' + target, missing: '待确认画布' }
  const readOnly = mode === 'current' && (turn ? ['readOnly', 'cardDraft', 'prompt', 'inspect', 'directions', 'status'].includes(turn.assetFeedback ?? '')
    : turnPurpose(draft || user?.content || '').readOnly)
  const purpose = readOnly ? (en ? 'Read only' : '只读当前画布') : labels[mode]
  const label = showLast ? (en ? 'Last · ' + purpose : '上轮 · ' + purpose?.replace(/^操作/u, '')) : purpose
  const prev = previous || (en ? 'None' : '无')
  const summary = en ? 'Current canvas ' + current + ', previous canvas ' + prev : '当前画布「' + current + '」，之前的画布「' + prev + '」'
  const detail = first && mode === 'idle' ? en
    ? (empty ? 'Empty canvas. ' : '') + 'Paste your draft or specify a canvas to work on.'
    : (empty ? '空白画布。' : '') + '可贴原稿，或指定要操作的画布。' : ''
  return <div className="canvas-assistant__scope" data-scope={readOnly ? 'readOnly' : mode} role="status" aria-atomic="true">
    {serviceChanged && <div>{en ? 'Previous provider not matched. Earlier messages stay here.' : '无法确认与上轮使用同一服务，本次不会附带旧对话。'}</div>}
    <div className="canvas-scope__line" title={[summary, label, unknown || detail].filter(Boolean).join(' · ')}>
      <span><IconLayoutBoard size={15} stroke={1.65} aria-hidden="true" />
        {previous ? (en ? 'Current' : '当前') : (en ? 'Canvas' : '当前画布')} <bdi>{current}</bdi></span>
      <span className={previous ? undefined : 'canvas-assistant__sr-only'}>{en ? 'Previous' : '之前'} <bdi>{prev}</bdi></span>
      {label && <strong>{label}</strong>}
    </div>
  </div>
}
