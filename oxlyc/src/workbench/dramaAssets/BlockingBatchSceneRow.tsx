import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { blockingIssue } from './blockingIssue'
import type { BlockingBatchRow, BlockingBatchSlot } from '../../../electron/shared/blockingBatch'
import type { BlockingGenerationJob } from '../../../electron/shared/blockingGeneration'

const phaseName = (slot: BlockingBatchSlot) => slot === 'A' ? i18n.t('runtime.sceneBlocking.opening') : i18n.t('runtime.sceneBlocking.afterMove')

export function BatchCheckbox({ count, total, label, disabled, onChange }: {
  count: number; total: number; label: string; disabled: boolean; onChange: (checked: boolean) => void
}) {
  return <input type="checkbox" aria-label={label} disabled={disabled}
    checked={total > 0 && count === total}
    ref={element => { if (element) element.indeterminate = count > 0 && count < total }}
    onChange={event => onChange(event.target.checked)} />
}

export function BlockingBatchSceneRow({ row, selected, job, available, disabled, error, onSelect, onRecover }: {
  row: BlockingBatchRow; selected: BlockingBatchSlot[]; job?: BlockingGenerationJob
  available: boolean; disabled: boolean; error?: string
  onSelect: (slots: BlockingBatchSlot[]) => void; onRecover: () => void
}) {
  const { t } = useTranslation()
  const title = row.sceneId + (row.name && row.name !== row.sceneId ? ' · ' + row.name : '')
  const status = job?.status === 'queued' ? t('runtime.sceneBlocking.queued')
    : job?.status === 'running' || job?.status === 'preparing' ? (job.slot ? t('runtime.sceneBlocking.drawingPhase', { phase: phaseName(job.slot) }) : t('runtime.sceneBlocking.preparing'))
    : job?.status === 'recoverable' ? t('runtime.sceneBlocking.recoverable') : !row.missing.length && !row.error ? t('runtime.sceneBlocking.done') : ''
  return <li>
    <label className="blocking-batch-scene">
      <BatchCheckbox label={t('runtime.sceneBlocking.chooseScene') + ' ' + title} count={selected.length} total={row.missing.length}
        disabled={disabled || !available} onChange={checked => onSelect(checked ? row.missing : [])} />
      <strong>{title}</strong>
    </label>
    <div className="blocking-batch-phases">
      {available && row.missing.map(slot => {
        const needsOpening = slot === 'B' && row.missing.includes('A') && !selected.includes('A')
        return <label key={slot} title={needsOpening ? t('runtime.sceneBlocking.selectOpeningFirst') : undefined}>
          <input type="checkbox" aria-label={t('runtime.sceneBlocking.phaseTitle', { title, phase: phaseName(slot) })}
            disabled={disabled || needsOpening} checked={selected.includes(slot)}
            onChange={event => onSelect(event.target.checked ? [...selected, slot]
              : slot === 'A' ? [] : selected.filter(item => item !== slot))} />
          {phaseName(slot)}
        </label>
      })}
      {status && <span>{status}</span>}
      {job?.status === 'recoverable' && <button type="button" onClick={onRecover}>{t('runtime.sceneBlocking.retrieve')}</button>}
    </div>
    {error && <small className="blocking-batch-error">{blockingIssue(error)}</small>}
  </li>
}
