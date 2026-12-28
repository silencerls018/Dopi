import { assetText } from './assetText'
import { useContext } from 'react'
import { IconWriting } from '@tabler/icons-react'
import { promptChangeForCard, type PromptReview } from '../../../electron/shared/drama/assetPromptReview'
import { PendingWritingContext, type Preview } from './usePendingWriting'
import { PromptTextActions } from './PromptTextActions'
import './pendingWritingNotice.css'

function sourceOf(review: PromptReview) {
  const profile = review.writing?.profile
  return profile?.mode === 'builtin' ? assetText('总表内置规范') : profile?.source || assetText('批量写词')
}

export function PendingWritingNotice({ preview: { review, issue }, open }: { preview: Preview; open: () => void }) {
  if (!review && !issue) return null
  return <div className="pending-writing-notice" aria-live="polite">
    <IconWriting size={18} aria-hidden />
    {review ? <>
      <strong className="rewrite-pending">{assetText('候选提示词 ·')} {review.changed.length} {assetText('项待审核')}</strong>
      <span>{sourceOf(review)} {assetText('· 尚未替换资产卡原文')}</span>
    </> : <span role="alert">{issue}</span>}
    <button type="button" onClick={open}>{review ? assetText('查看候选提示词') : assetText('打开写词审核')}</button>
  </div>
}

export function PendingCardPrompt({ assetId }: { assetId: string }) {
  const { review } = useContext(PendingWritingContext)
  const change = review?.changed.find(row => row.asset.id === assetId)
  if (!review || !change) return null
  const body = promptChangeForCard(change)
  return <details className="pending-card-prompt">
    <summary>{assetText('查看候选提示词 ·')} {sourceOf(review)} {assetText('· 待审核')}</summary>
    <div className="drama-writing-field-heading">
      <strong>{assetText('候选原文')}</strong><PromptTextActions label={assetText('候选原文')} text={body} />
    </div>
    <p>{body}</p>
    {change.editPrompt && change.editPrompt !== change.prompt && <>
      <div className="drama-writing-field-heading">
        <strong>{assetText('参考图编辑词')}</strong><PromptTextActions label={assetText('候选参考图编辑词')} text={change.editPrompt} />
      </div>
      <p>{change.editPrompt}</p>
    </>}
    <small>{assetText('这版尚未应用。返回资产库，点「查看候选提示词」即可对比并采纳。')}</small>
  </details>
}
