import { IconCopy, IconFilePlus } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isMacCanvasPlatform } from './canvasPointerGestureModel'

const shortcutModifier = isMacCanvasPlatform(typeof navigator === 'undefined' ? '' : navigator.platform) ? '⌘' : 'Ctrl+'

export function CanvasMenuShortcut({ letter }: { letter: 'C' | 'D' | 'V' }) {
  return <kbd aria-hidden="true" className="ml-auto shrink-0 whitespace-nowrap font-sans text-micro text-oxlyc-ink-60">
    {shortcutModifier}{letter}
  </kbd>
}

/** Right-clicking a node outside the selection should act on that node alone. */
export function NodeCopyMenuItems({ nodeIds, onClose, compact }: {
  nodeIds: readonly string[]
  onClose: () => void
  compact?: boolean
}) {
  const { t } = useTranslation()
  const className = compact
    ? 'flex w-full items-center gap-3 px-2.5 py-1 text-left text-caption text-oxlyc-ink-80 hover:bg-oxlyc-ink-05'
    : 'flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05'
  return <>
    <button type="button" role="menuitem" className={className}
      title={t('generationCommon.nodeTag.copyHint')}
      onClick={() => {
        useGenerationCanvasStore.getState().copySelectedNodes(nodeIds)
        onClose()
      }}>
      {!compact && <IconCopy size={15} aria-hidden="true" />}
      {t(nodeIds.length > 1 ? 'generationCommon.nodeTag.copySelected' : 'generationCommon.nodeTag.copy')}
      <CanvasMenuShortcut letter="C" />
    </button>
    <button type="button" role="menuitem" className={className}
      title={t('generationCommon.nodeTag.duplicateHint')}
      onClick={() => {
        useGenerationCanvasStore.getState().duplicateNodesWithConnections(nodeIds)
        onClose()
      }}>
      {!compact && <IconFilePlus size={15} aria-hidden="true" />}
      {t('generationCommon.nodeTag.duplicate')}
      <CanvasMenuShortcut letter="D" />
    </button>
  </>
}
