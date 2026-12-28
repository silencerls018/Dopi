import { IconFile, IconFileText, IconPhoto, IconPuzzle, IconTable, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycLoadingMark } from '../../../design'
import { cn } from '../../../utils/cn'
import { attachmentTypeLabel, formatAttachmentSize, type ComposerAttachment } from './composerAttachmentTypes'

function fileExt(fileName: string): string {
  const ext = (fileName.split('.').pop() || '').trim().toLowerCase()
  return ext && ext !== fileName.toLowerCase() ? ext : ''
}

function FileGlyph({ fileName }: { fileName: string }): React.JSX.Element {
  const ext = fileExt(fileName)
  if (['xls', 'xlsx', 'csv'].includes(ext)) return <IconTable size={16} stroke={1.5} />
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'markdown'].includes(ext)) return <IconFileText size={16} stroke={1.5} />
  return <IconFile size={16} stroke={1.5} />
}

function RemoveButton({ onRemove, className }: { onRemove: () => void; className?: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={t('creationAi.attachmentRail.remove')}
      className={cn('grid size-6 place-items-center cursor-pointer', className)}
      onClick={onRemove}
    >
      {className?.includes('absolute') ? (
        <span
          className={cn(
            'grid size-4 place-items-center rounded-pill border border-oxlyc-paper bg-oxlyc-ink text-oxlyc-paper',
          )}
        >
          <IconX size={10} stroke={2} />
        </span>
      ) : (
        <IconX size={13} stroke={1.6} />
      )}
    </button>
  )
}

function AttachmentChip({
  attachment,
  onRemove,
  readOnly,
}: {
  attachment: ComposerAttachment
  onRemove: () => void
  readOnly?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const uploading = attachment.status === 'uploading'
  const error = attachment.status === 'error'

  if (attachment.kind === 'image') {
    return (
      <div
        className={cn(
          'relative size-12 shrink-0 overflow-hidden rounded-oxlyc-sm border bg-oxlyc-ink-10',
          error ? 'border-workbench-danger' : 'border-oxlyc-line',
        )}
        title={error ? attachment.error : attachment.fileName}
        data-attachment-status={attachment.status}
      >
        {attachment.url || attachment.previewUrl ? (
          <img
            src={attachment.url || attachment.previewUrl}
            alt={attachment.fileName}
            className="size-full select-none object-cover"
            draggable={false}
          />
        ) : (
          <span className="grid size-full place-items-center text-oxlyc-ink-40">
            <IconPhoto size={18} stroke={1.5} />
          </span>
        )}
        {uploading ? (
          <span className="absolute inset-0 grid place-items-center bg-oxlyc-paper/60">
            <OxlycLoadingMark size={15} />
          </span>
        ) : null}
        {readOnly ? null : <RemoveButton onRemove={onRemove} className="absolute -right-1 -top-1" />}
      </div>
    )
  }

  const skill = attachment.skillFileCount !== undefined
  const caption = skill
    ? attachment.skillFileCount ? t('runtime.attachments.packedSkill', { count: attachment.skillFileCount }) : t('runtime.attachments.packingSkill')
    : [attachmentTypeLabel(attachment.fileName, attachment.contentType), formatAttachmentSize(attachment.sizeBytes)].filter(Boolean).join(' · ')
  return (
    <div
      className={cn(
        'flex h-12 max-w-[184px] shrink-0 items-center gap-2 rounded-oxlyc-sm border bg-oxlyc-ink-05 pl-2 pr-1',
        error ? 'border-workbench-danger' : 'border-oxlyc-line',
      )}
      title={error ? attachment.error : attachment.fileName}
      data-attachment-status={attachment.status}
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-oxlyc-sm bg-oxlyc-ink-10 text-oxlyc-ink-60">
        {uploading ? <OxlycLoadingMark size={15} /> : skill ? <IconPuzzle size={16} stroke={1.5} /> : <FileGlyph fileName={attachment.fileName} />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-body-sm text-oxlyc-ink">{attachment.fileName}</span>
        <span className="truncate text-micro text-oxlyc-ink-60">
          {error ? t('creationAi.attachmentRail.uploadFailed') : caption}
        </span>
      </span>
      {readOnly ? null : (
        <RemoveButton
          onRemove={onRemove}
          className="ml-auto shrink-0 rounded-oxlyc-sm text-oxlyc-ink-40 hover:bg-oxlyc-ink-10 hover:text-oxlyc-ink"
        />
      )}
    </div>
  )
}

export function AttachmentRail({
  attachments,
  onRemove,
  readOnly,
  className,
}: {
  attachments: ComposerAttachment[]
  onRemove?: (id: string) => void
  readOnly?: boolean
  className?: string
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!attachments.length) return null
  return (
    <div className={cn('flex flex-wrap gap-2', className)} aria-label={t('creationAi.attachmentRail.aria')}>
      {attachments.map((attachment) => (
        <AttachmentChip
          key={attachment.id}
          attachment={attachment}
          readOnly={readOnly}
          onRemove={() => onRemove?.(attachment.id)}
        />
      ))}
    </div>
  )
}
