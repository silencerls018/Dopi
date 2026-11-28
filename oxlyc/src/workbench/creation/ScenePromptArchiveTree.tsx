import React from 'react'
import { IconChevronDown, IconChevronRight, IconFileText } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { promptVariantDurationSeconds } from '../../shared/promptDuration'
import {
  directorPromptArchiveVariants,
  type ArchivedPromptSelection,
  type DirectorPromptArchiveEntry,
  type DirectorPromptVariant,
} from './directorPromptArchive'

export function archivedPromptSelectionKey(selection: ArchivedPromptSelection): string {
  return `${selection.entryId}:${selection.variant}:${selection.unit.unitId}`
}

type Props = {
  entry: DirectorPromptArchiveEntry
  selectedKey: string
  onSelect: (selection: ArchivedPromptSelection) => void
}

export default function ScenePromptArchiveTree({ entry, selectedKey, onSelect }: Props): JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState<Set<DirectorPromptVariant>>(() => new Set())

  return (
    <div className="mt-1 border-t border-oxlyc-line pt-1">
      <div className="px-1.5 pb-1 text-micro font-medium text-oxlyc-ink-30">
        {t('creationOutline.promptArchive')}
      </div>
      {directorPromptArchiveVariants(entry).map((variant) => {
        const units = entry.variants[variant]
        if (!units.length) return null
        const isOpen = expanded.has(variant)
        return (
          <div key={variant}>
            <button
              type="button"
              onClick={() => setExpanded((current) => {
                const next = new Set(current)
                if (next.has(variant)) next.delete(variant)
                else next.add(variant)
                return next
              })}
              className="w-full h-7 px-1 flex items-center gap-1 rounded-oxlyc-sm text-caption font-medium text-oxlyc-ink-60 hover:bg-oxlyc-ink-10"
              aria-expanded={isOpen}
            >
              {isOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
              <span>{t('creationOutline.promptVersion', { seconds: promptVariantDurationSeconds(variant) })}</span>
              <span className="ml-auto text-micro text-oxlyc-ink-30">{units.length}</span>
            </button>
            {isOpen ? (
              <div className="ml-3 pl-2 border-l border-oxlyc-line">
                {units.map((unit, index) => {
                  const selection: ArchivedPromptSelection = {
                    entryId: entry.id,
                    taskId: entry.taskId,
                    scriptTitle: entry.scriptTitle,
                    sceneCode: entry.sceneCode,
                    sceneTitle: entry.sceneTitle,
                    variant,
                    unit,
                  }
                  const key = archivedPromptSelectionKey(selection)
                  return (
                    <button
                      type="button"
                      key={key}
                      onClick={() => onSelect(selection)}
                      className={cn(
                        'w-full min-h-8 py-1 pr-1 flex items-start gap-1.5 rounded-r-oxlyc-sm text-left',
                        selectedKey === key
                          ? 'bg-oxlyc-accent-soft text-oxlyc-accent'
                          : 'text-oxlyc-ink-50 hover:bg-oxlyc-ink-10 hover:text-oxlyc-ink-70',
                      )}
                      title={unit.prompt}
                    >
                      <IconFileText size={13} className="mt-0.5 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-caption font-medium">
                          {t('creationOutline.promptItem', { index: index + 1, seconds: unit.durationSeconds })}
                        </span>
                        <span className="block truncate text-micro text-oxlyc-ink-30">{unit.prompt}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
