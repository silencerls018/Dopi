import type { BlockingBatchRow, BlockingBatchSlot } from '../../../electron/shared/blockingBatch'
import type { BlockingGenerationJob } from '../../../electron/shared/blockingGeneration'

const phaseName = (slot: BlockingBatchSlot) => slot === 'A' ? '开场' : '走位后'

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
  const title = row.sceneId + (row.name && row.name !== row.sceneId ? ' · ' + row.name : '')
  const status = job?.status === 'queued' ? '排队中'
    : job?.status === 'running' || job?.status === 'preparing' ? (job.slot ? '正在生成' + phaseName(job.slot) + '图' : '正在准备')
    : job?.status === 'recoverable' ? '结果待取回' : !row.missing.length && !row.error ? '已完成' : ''
  return <li>
    <label className="blocking-batch-scene">
      <BatchCheckbox label={'选择场次 ' + title} count={selected.length} total={row.missing.length}
        disabled={disabled || !available} onChange={checked => onSelect(checked ? row.missing : [])} />
      <strong>{title}</strong>
    </label>
    <div className="blocking-batch-phases">
      {available && row.missing.map(slot => {
        const needsOpening = slot === 'B' && row.missing.includes('A') && !selected.includes('A')
        return <label key={slot} title={needsOpening ? '请先勾选本场开场图' : undefined}>
          <input type="checkbox" aria-label={title + ' ' + phaseName(slot) + '图'}
            disabled={disabled || needsOpening} checked={selected.includes(slot)}
            onChange={event => onSelect(event.target.checked ? [...selected, slot]
              : slot === 'A' ? [] : selected.filter(item => item !== slot))} />
          {phaseName(slot)}
        </label>
      })}
      {status && <span>{status}</span>}
      {job?.status === 'recoverable' && <button type="button" onClick={onRecover}>取回结果</button>}
    </div>
    {error && <small className="blocking-batch-error">{error}</small>}
  </li>
}
