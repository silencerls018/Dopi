import React from 'react'
import { promptVariantDurationSeconds } from '../../shared/promptDuration'
import { IconArrowBackUp, IconCheck, IconCopy, IconSend2, IconX } from '@tabler/icons-react'
import { EditorContent, type JSONContent } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../ui/toast'
import { useOxlycRichTextEditor } from '../common/useOxlycRichTextEditor'
import { archivedPromptContentToText, archivedPromptTextToContent } from './archivedPromptEditorContent'
import {
  editableDirectorPrompt,
  formatDirectorPromptForEditing,
  type ArchivedPromptSelection,
} from './directorPromptArchive'
import { useDirectorPromptArchiveStore } from './directorPromptArchiveStore'
import CanvasTargetDialog from './CanvasTargetDialog'
import { openTarget } from './createNodeFromSelection'
import { directorPromptTargets, pushDirectorPromptUnitToCanvas } from './directorPromptCanvasDelivery'

type Props = {
  selection: ArchivedPromptSelection
  onClose: () => void
  onTextChange: (value: string | undefined) => void
}

export default function ArchivedPromptViewer({ selection, onClose, onTextChange }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [sending, setSending] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [value, setValue] = React.useState(() => editableDirectorPrompt(selection.unit))
  const editPrompt = useDirectorPromptArchiveStore((state) => state.editPrompt)
  const { unitId, prompt: originalPrompt, editedPrompt } = selection.unit
  const editorContent = React.useMemo(() => archivedPromptTextToContent(value), [value])

  const update = React.useCallback((next: string): void => {
    setValue(next)
    editPrompt(selection.entryId, selection.variant, selection.unit.unitId, next)
    onTextChange(next)
  }, [editPrompt, onTextChange, selection.entryId, selection.unit.unitId, selection.variant])

  const handleEditorChange = React.useCallback((content: JSONContent): void => {
    update(archivedPromptContentToText(content))
  }, [update])

  const { editor } = useOxlycRichTextEditor({
    content: editorContent,
    highlightVideoPromptHeadings: true,
    highlightPromptTextColorRules: true,
    onChange: handleEditorChange,
  })

  React.useEffect(() => {
    setValue(editedPrompt ?? formatDirectorPromptForEditing(originalPrompt))
  }, [editedPrompt, originalPrompt, selection.entryId, selection.variant, unitId])

  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  const restore = (): void => {
    const original = formatDirectorPromptForEditing(selection.unit.prompt)
    editPrompt(selection.entryId, selection.variant, selection.unit.unitId, undefined)
    setValue(original)
    onTextChange(undefined)
  }

  const unitKey = [selection.taskId, selection.variant, selection.unit.unitId].join(':')
  const pushToCanvas = (projectId: string, canvasId: string): void => {
    const owners = directorPromptTargets(unitKey)
    if (owners.length > 1 || (owners.length && owners[0] !== canvasId)) throw new Error(t('creationAi.studio.protect'))
    openTarget(projectId, canvasId)
    const outcome = pushDirectorPromptUnitToCanvas({
      taskId: selection.taskId,
      scriptTitle: selection.scriptTitle,
      variant: selection.variant,
      unit: {
        unit_id: selection.unit.unitId,
        shot_ids: selection.unit.shotIds,
        duration_seconds: selection.unit.durationSeconds,
        audible_speaker: selection.unit.audibleSpeaker,
        prompt: value,
      },
      prompt: value,
    })
    if (outcome.skippedNodes) throw new Error(t('creationAi.studio.protect'))
    setSending(false)
    toast(t('creationOutline.pushedToCanvas'), 'success')
  }

  return (
    <section className="creation-prompt-viewer h-full min-h-0 flex flex-col border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper overflow-hidden">
      {sending && <CanvasTargetDialog title={t('creationOutline.pushToCanvas')} sceneCode={selection.sceneCode}
        initialCanvasId={directorPromptTargets(unitKey)[0]} excerpt={value}
        onCancel={() => setSending(false)} onConfirm={pushToCanvas}/>}
      <header className="shrink-0 px-4 py-3 flex flex-wrap items-center gap-3 border-b border-oxlyc-line">
        <div className="min-w-[160px] flex-1">
          <h2 className="truncate text-body-sm font-semibold text-oxlyc-ink">{selection.sceneTitle}</h2>
          <p className="mt-0.5 text-caption text-oxlyc-ink-40">
            {t('creationOutline.promptViewerMeta', {
              version: promptVariantDurationSeconds(selection.variant),
              seconds: selection.unit.durationSeconds,
              shots: selection.unit.shotIds.join('、'),
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={restore}
          className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-10"
        >
          <IconArrowBackUp size={14} />
          {t('creationOutline.restorePrompt')}
        </button>
        <button
          type="button"
          onClick={() => void copy()}
          className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-10"
        >
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          {copied ? t('creationOutline.copied') : t('creationOutline.copyPrompt')}
        </button>
        <button
          type="button"
          onClick={() => setSending(true)}
          disabled={!value.trim()}
          className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-oxlyc-sm bg-oxlyc-accent text-caption font-medium text-white hover:opacity-90 disabled:opacity-40"
        >
          <IconSend2 size={14} />
          {t('creationOutline.pushToCanvas')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="size-8 grid place-items-center rounded-oxlyc-sm text-oxlyc-ink-40 hover:bg-oxlyc-ink-10 hover:text-oxlyc-ink-70"
          aria-label={t('creationOutline.closePrompt')}
        >
          <IconX size={16} />
        </button>
        </div>
      </header>
      <div className="min-h-0 flex-1 p-4">
        <div
          aria-label={t('creationOutline.promptText')}
          className="creation-prompt-viewer__editor w-full h-full min-h-[240px] overflow-auto rounded-oxlyc border border-oxlyc-line bg-workbench-bg"
        >
          <EditorContent editor={editor} />
        </div>
      </div>
    </section>
  )
}
