import React from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { IconFeather, IconBold, IconH1, IconH2, IconItalic, IconPhoto, IconVideo } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design/workbenchActions'
import { cn } from '../../utils/cn'
import { createNodeFromSelection, existingSelectionNode, type SelectionGenerationKind } from './createNodeFromSelection'
import { readPassage, type Passage } from './scriptLinks'
import CanvasTargetDialog from './CanvasTargetDialog'
import { useWorkbenchStore } from '../workbenchStore'

type SelectionGeneratePopoverProps = {
  editor: Editor | null
  sceneCode?: string
  selectedText: string
  selectionVersion: number
  onCreated?: () => void
  onAsk?: () => void
}

type SelectionPopoverPosition = {
  left: number
  top: number
  placement: 'top' | 'bottom'
}

type SelectionFormatAction = {
  id: string
  label: string
  active?: boolean
  icon: React.JSX.Element
  onClick: () => void
}

const POPOVER_WIDTH = 210
const POPOVER_HEIGHT = 40
const POPOVER_OFFSET = 10

function resolveSelectionPosition(editor: Editor, root: HTMLElement | null, width = POPOVER_WIDTH): SelectionPopoverPosition | null {
  if (!root) return null
  const { from, to, empty } = editor.state.selection
  if (empty || from === to) return null
  const start = editor.view.coordsAtPos(from)
  const end = editor.view.coordsAtPos(to)
  const rootRect = root.getBoundingClientRect()
  const selectionLeft = Math.min(start.left, end.left)
  const selectionRight = Math.max(start.right, end.right)
  const selectionTop = Math.min(start.top, end.top)
  const selectionBottom = Math.max(start.bottom, end.bottom)
  const preferredLeft = selectionLeft + (selectionRight - selectionLeft) / 2 - rootRect.left - width / 2
  const left = Math.max(12, Math.min(preferredLeft, Math.max(12, rootRect.width - width - 12)))
  const topPlacementTop = selectionTop - rootRect.top - POPOVER_HEIGHT - POPOVER_OFFSET
  const after = selectionBottom - rootRect.top + POPOVER_OFFSET
  const atEnd = to >= editor.state.doc.content.size - 1
  if (atEnd && after + POPOVER_HEIGHT + 8 <= rootRect.height) return { left, top: after, placement: 'bottom' }
  if (topPlacementTop >= 8) {
    return { left, top: topPlacementTop, placement: 'top' }
  }
  return {
    left,
    top: Math.min(selectionBottom - rootRect.top + POPOVER_OFFSET, Math.max(8, rootRect.height - POPOVER_HEIGHT - 8)),
    placement: 'bottom',
  }
}

export default function SelectionGeneratePopover({
  editor,
  sceneCode,
  selectedText,
  selectionVersion,
  onCreated,
  onAsk,
}: SelectionGeneratePopoverProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const normalizedText = selectedText.trim()
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = React.useState<SelectionPopoverPosition | null>(null)
  const [draft, setDraft] = React.useState<{ kind: SelectionGenerationKind; passage: Passage; document: unknown } | null>(null)

  const updatePosition = React.useCallback(() => {
    if (!editor || editor.isDestroyed || !normalizedText) {
      setPosition(null)
      return
    }
    const root = (rootRef.current?.closest('.workbench-editor') ??
      editor.view.dom.closest('.workbench-editor')) as HTMLElement | null
    setPosition(resolveSelectionPosition(editor, root, rootRef.current?.offsetWidth || POPOVER_WIDTH))
  }, [editor, normalizedText])

  const showing = Boolean(position && !draft)
  React.useLayoutEffect(() => {
    updatePosition()
  }, [selectionVersion, updatePosition, showing])

  React.useEffect(() => {
    if (!editor || !normalizedText) return
    const root = (rootRef.current?.closest('.workbench-editor') ??
      editor.view.dom.closest('.workbench-editor')) as HTMLElement | null
    const scrollRoot = root?.querySelector('.workbench-editor__scroll')
    let raf = 0
    const frame = () => {
      cancelAnimationFrame(raf)
      raf = window.requestAnimationFrame(updatePosition)
    }
    const onScroll = () => {
      frame()
    }
    const onResize = () => {
      frame()
    }
    const observer = new ResizeObserver(onResize)
    if (root) observer.observe(root)
    scrollRoot?.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      scrollRoot?.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
    }
  }, [editor, normalizedText, updatePosition])

  if (draft) return <CanvasTargetDialog title={t(draft.kind === 'image' ? 'creationAi.selection.image' : 'creationAi.selection.video')}
    sceneCode={draft.passage.sceneCode} excerpt={draft.passage.text}
    existing={id => Boolean(existingSelectionNode(draft.passage, draft.kind, id))}
    onCancel={() => setDraft(null)}
    onConfirm={(projectId, canvasId) => {
      if (useWorkbenchStore.getState().workbenchDocument !== draft.document) throw new Error(t('creationAi.studio.stale'))
      createNodeFromSelection(projectId, canvasId, draft.passage, draft.kind)
      setDraft(null)
      onCreated?.()
    }}
  />
  if (!normalizedText || !editor || !position) return null

  const handleCreate = (kind: SelectionGenerationKind) => {
    const { doc, selection } = editor.state
    const passage = readPassage(doc, selection.from, selection.to, sceneCode, useWorkbenchStore.getState().workbenchDocument.sceneBreaks)
    if (passage) setDraft({ kind, passage, document: useWorkbenchStore.getState().workbenchDocument })
  }

  const formatActions: SelectionFormatAction[] = [
    {
      id: 'bold',
      label: t('creationAi.selection.bold'),
      icon: <IconBold size={14} />,
      active: editor.isActive('bold'),
      onClick: () => editor.chain().focus().toggleBold().run(),
    },
    {
      id: 'italic',
      label: t('creationAi.selection.italic'),
      icon: <IconItalic size={14} />,
      active: editor.isActive('italic'),
      onClick: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      id: 'h1',
      label: t('creationAi.selection.heading1'),
      icon: <IconH1 size={15} />,
      active: editor.isActive('heading', { level: 1 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: 'h2',
      label: t('creationAi.selection.heading2'),
      icon: <IconH2 size={15} />,
      active: editor.isActive('heading', { level: 2 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
  ]

  return (
    <div
      ref={rootRef}
      className={cn(
        'workbench-selection-popover',
        'absolute z-20 inline-flex items-center',
        'w-[210px] h-[40px] gap-[5px] p-1 pr-[5px]',
        'border border-workbench-border rounded-oxlyc-lg',
        'bg-workbench-overlay shadow-workbench-pop',
        'backdrop-blur-[18px] backdrop-saturate-[1.06]',
        'origin-[50%_100%]',
      )}
      role="toolbar"
      aria-label={t('creationAi.selection.toolbar')}
      data-placement={position.placement}
      style={{ left: position.left, top: position.top }}
    >
      {onAsk && <WorkbenchIconButton className="workbench-selection-popover__tool--generate h-[30px] inline-flex items-center"
        label={t('creationAi.studio.assist')} onMouseDown={event => event.preventDefault()} onClick={onAsk}
        icon={<><IconFeather size={15} /><span>{t('creationAi.studio.assist')}</span></>} />}
      <div
        className={cn('workbench-selection-popover__format-group', 'inline-flex items-center gap-[3px] shrink-0')}
        aria-label={t('creationAi.selection.formatting')}
      >
        {formatActions.map((action) => (
          <WorkbenchIconButton
            key={action.id}
            className={cn(
              'workbench-selection-popover__tool',
              'h-[30px] w-[28px] inline-flex items-center justify-center',
              'border border-transparent rounded-workbench-control',
              'bg-transparent text-workbench-muted',
              'cursor-pointer',
              'hover:border-[color-mix(in_srgb,var(--workbench-accent)_14%,transparent)]',
              'hover:bg-workbench-accent-soft hover:text-workbench-accent',
            )}
            label={action.label}
            data-active={action.active ? 'true' : 'false'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={action.onClick}
            icon={action.icon}
          />
        ))}
      </div>
      <div
        className={cn(
          'workbench-selection-popover__divider',
          'self-stretch w-px mx-[2px] my-[3px] bg-workbench-border-soft',
        )}
      />
      <div
        className={cn('workbench-selection-popover__generate-group', 'inline-flex items-center gap-[3px] shrink-0')}
        aria-label={t('creationAi.selection.generate')}
      >
        <WorkbenchIconButton
          className={cn(
            'workbench-selection-popover__tool workbench-selection-popover__tool--generate',
            'h-[30px] w-[30px] inline-flex items-center justify-center',
            'border border-workbench-border-soft rounded-workbench-control',
            'bg-workbench-surface text-workbench-ink',
            'cursor-pointer',
            'hover:border-[color-mix(in_srgb,var(--workbench-accent)_18%,transparent)]',
            'hover:bg-workbench-accent-soft hover:text-workbench-accent',
          )}
          label={t('creationAi.selection.image')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => handleCreate('image')}
          icon={<><IconPhoto size={14} /><span>{t('creationAi.selection.image')}</span></>}
        />
        <WorkbenchIconButton
          className={cn(
            'workbench-selection-popover__tool workbench-selection-popover__tool--generate',
            'h-[30px] w-[30px] inline-flex items-center justify-center',
            'border border-workbench-border-soft rounded-workbench-control',
            'bg-workbench-surface text-workbench-ink',
            'cursor-pointer',
            'hover:border-[color-mix(in_srgb,var(--workbench-accent)_18%,transparent)]',
            'hover:bg-workbench-accent-soft hover:text-workbench-accent',
          )}
          label={t('creationAi.selection.video')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => handleCreate('video')}
          icon={<><IconVideo size={14} /><span>{t('creationAi.selection.video')}</span></>}
        />
      </div>
    </div>
  )
}
