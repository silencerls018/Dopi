import { assetText } from './assetText'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { IconBox, IconBuildingSkyscraper, IconChevronDown, IconPencil, IconUser } from '@tabler/icons-react'
import { promptChangeForCard } from '../../../electron/shared/drama/assetPromptReview'
import { assetCardPrompt } from '../../../electron/shared/drama/wardrobeEdit'
import { imagePromptBody } from './imagePromptBody'
import { PromptTextActions } from './PromptTextActions'
import { categoryNames } from './librarySession'
import { assetNeedsWriting } from './model'
import type { PromptReview } from './promptReviewCheckpoint'
import './promptReviewList.css'

type Change = PromptReview['changed'][number]
type Props = {
  changes: PromptReview['changed']
  accepted: ReadonlySet<string>
  disabled: boolean
  onChange: (accepted: string[]) => void
}

const categoryIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const edited = ({ asset }: Change) => asset.prompt !== asset.sourcePrompt

function ComparePair({ current, next, label = assetText('提示词') }: { current?: string; next?: string; label?: string }) {
  const currentLabel = assetText('当前{0}', label)
  const nextLabel = assetText('新{0}', label)
  return <div className="prompt-review-pair">
    <div>
      <div className="drama-writing-field-heading"><strong>{currentLabel}</strong>
        {current?.trim() && <PromptTextActions label={currentLabel} text={current} />}</div>
      <p>{current?.trim() ? current : <span>{assetText('暂无')}</span>}</p>
    </div>
    <div>
      <div className="drama-writing-field-heading"><strong>{nextLabel}</strong>
        {next?.trim() && <PromptTextActions label={nextLabel} text={next} />}</div>
      <p>{next?.trim() ? next : <span>{assetText('应用后移除')}</span>}</p>
    </div>
  </div>
}

function PromptComparison({ change }: { change: Change }) {
  const { asset, editPrompt, statePrompts } = change
  const current = assetCardPrompt(asset)
  const reference = [...new Set(asset.dependencies.map(dep => dep.editPrompt).filter(Boolean))].join('\n\n')
  const previousStates = new Map(asset.statePrompts?.map(state => [state.label, state]))
  const nextStates = new Map(statePrompts?.map(state => [state.label, state]))
  const labels = [...new Set([...nextStates.keys(), ...previousStates.keys()])]
  return <>
    <ComparePair current={current} next={promptChangeForCard(change)} />
    {editPrompt && (editPrompt !== change.prompt || reference && reference !== current) &&
      <ComparePair label={assetText('参考图编辑词')} current={reference} next={editPrompt} />}
    {!!labels.length && <section className="prompt-review-states" aria-label={assetText('候选分状态提示词')}>
      {labels.map(label => {
        const before = previousStates.get(label)
        const after = nextStates.get(label)
        return <details key={label}>
          <summary>{label}</summary>
          <ComparePair current={before && imagePromptBody(before)} next={after && imagePromptBody(after)} />
          {(before?.editPrompt || after?.editPrompt) &&
            <ComparePair label={assetText('参考图编辑词')} current={before?.editPrompt} next={after?.editPrompt} />}
        </details>
      })}
    </section>}
  </>
}

function ReviewRow({ change, checked, disabled, single, onToggle }: {
  change: Change; checked: boolean; disabled: boolean; single: boolean; onToggle: () => void
}) {
  const [expanded, setExpanded] = useState<boolean>()
  const row = useRef<HTMLLIElement>(null)
  const id = useId()
  const open = expanded ?? single
  const { asset } = change
  const Icon = categoryIcons[asset.category]
  const compare = open ? assetText('收起对比') : assetText('查看对比')
  useLayoutEffect(() => {
    if (expanded) row.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded])
  return <li ref={row} className="prompt-review-row" data-expanded={open}>
    <div className="prompt-review-main">
      <label className="prompt-review-check">
        <input type="checkbox" aria-label={assetText('采纳 ') + asset.name} checked={checked} disabled={disabled} onChange={onToggle}
          aria-describedby={edited(change) ? id + '-edited' : undefined} />
      </label>
      <button type="button" className="prompt-review-toggle" aria-expanded={open} aria-controls={id}
        aria-label={compare + ' ' + asset.name} onClick={() => setExpanded(!open)}>
        <span className="prompt-review-name" title={asset.name}>{asset.name}</span>
        {edited(change) && <span className="prompt-review-edited" id={id + '-edited'}>
          <IconPencil size={14} stroke={1.6} aria-hidden="true" />{assetText('已编辑')}
        </span>}
        <span className="prompt-review-category"><Icon size={16} stroke={1.5} aria-hidden="true" />{assetText(categoryNames[asset.category])}</span>
        <span className="prompt-review-disclosure">
          <span>{compare}</span><IconChevronDown size={16} stroke={1.7} aria-hidden="true" />
        </span>
      </button>
    </div>
    <div id={id} hidden={!open} className="prompt-review-body">{open && <PromptComparison change={change} />}</div>
  </li>
}

export function PromptReviewList({ changes, accepted, disabled, onChange }: Props) {
  const all = changes.map(change => change.asset.id)
  const missing = changes.filter(change => assetNeedsWriting(change.asset)).map(change => change.asset.id)
  const manual = changes.filter(edited)
  const replacing = manual.filter(change => accepted.has(change.asset.id)).length
  const selected = all.filter(id => accepted.has(id))
  const allChecked = selected.length === all.length && all.length > 0
  const toggle = (id: string) => onChange(accepted.has(id) ? selected.filter(item => item !== id) : [...selected, id])
  return <div className="prompt-review-list">
    <div className="prompt-review-tools">
      <label className="prompt-review-check">
        <input type="checkbox" disabled={disabled || !all.length} checked={allChecked}
          ref={input => { if (input) input.indeterminate = selected.length > 0 && !allChecked }}
          onChange={() => onChange(allChecked ? [] : all)} />
        {allChecked ? assetText('取消全选') : assetText('全选')}
      </label>
      {!!missing.length && missing.length < all.length &&
        <button type="button" disabled={disabled} onClick={() => onChange(missing)}>{assetText('仅选缺词（{0}）', missing.length)}</button>}
      {!!manual.length && <span className="prompt-review-note" data-replacing={!!replacing} aria-live="polite">
        {replacing ? assetText(replacing === 1 ? '将覆盖 1 项手动修改' : '将覆盖 {0} 项手动修改', replacing)
          : assetText(manual.length === 1 ? '1 项已编辑，暂未选中' : '{0} 项已编辑，暂未选中', manual.length)}
      </span>}
    </div>
    <ul aria-label={assetText('待审核提示词')} className="prompt-review-scroll">
      {changes.map(change => <ReviewRow key={change.asset.id} change={change} single={all.length === 1}
        checked={accepted.has(change.asset.id)} disabled={disabled} onToggle={() => toggle(change.asset.id)} />)}
    </ul>
  </div>
}
