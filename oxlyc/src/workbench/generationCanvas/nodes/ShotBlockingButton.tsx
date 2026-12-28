import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { IconFocusCentered } from '@tabler/icons-react'
import { getDesktopBridge } from '../../../desktop/bridge'
import { OPEN_SCENE_BLOCKING, type BlockingEntryScope } from '../../dramaAssets/blockingEntryEvent'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useShotBlockingBadges } from './shotBlockingBadgeStore'

export function ShotBlockingButton({ nodeId, title }: { nodeId: string; title: string }) {
  const projectId = useProjectCanvasStore(s => s.projectId)
  const canvasId = useProjectCanvasStore(s => s.activeCanvasId)
  const badge = useShotBlockingBadges(s => projectId === s.projectId && canvasId ? s.canvases.get(canvasId)?.get(nodeId) : undefined)
  if (!projectId || !canvasId || !getDesktopBridge()?.sceneBlocking || badge === null) return null
  const assigned = badge && !badge.action && (badge.opening !== chatText('待定', 'Pending') || badge.closing !== chatText('待定', 'Pending'))
  const action = assigned ? chatText('开场 ', 'Opening ') + badge.opening + chatText(' → 结尾 ', ' → Closing ') + badge.closing : chatText('站位图（可选）', 'Blocking diagrams (optional)')
  return <button type="button" data-shot-blocking-entry={nodeId} aria-haspopup="dialog"
    className="absolute bottom-[calc(100%+6px)] right-0 z-[6] inline-flex min-h-6 max-w-[49%] items-center gap-1.5 rounded-oxlyc-sm border-0 bg-oxlyc-paper/90 px-2 py-0.5 text-caption text-oxlyc-ink shadow-oxlyc-sm hover:bg-workbench-hover focus-visible:outline-2 focus-visible:outline-oxlyc-accent"
    title={assigned || badge?.action ? badge?.detail : chatText('为本镜绘制人物站位图，或用文字指定人物位置', 'Create a blocking diagram or describe character positions in text')}
    aria-label={(title || chatText('视频节点', 'Video node')) + chatText(' · 人物站位 · ', ' · Blocking · ') + action}
    onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation()
      event.currentTarget.dispatchEvent(new CustomEvent<BlockingEntryScope>(OPEN_SCENE_BLOCKING, { bubbles: true, detail: { projectId, canvasId, nodeId } }))
    }}>
    <IconFocusCentered size={14} className="shrink-0" aria-hidden />
    {assigned ? <span className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-1 text-left leading-[13px]">
      <span className="text-oxlyc-ink-60">{chatText('开场', 'Opening')}</span><span className="truncate">{badge.opening}</span>
      <span className="text-oxlyc-ink-60">{chatText('结尾', 'Closing')}</span><span className="truncate">{badge.closing}</span>
    </span> : <span className="truncate">{action}</span>}
  </button>
}
