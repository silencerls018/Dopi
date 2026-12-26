import { useContext } from 'react'
import { IconWriting } from '@tabler/icons-react'
import { promptChangeForCard, type PromptReview } from '../../../electron/shared/drama/assetPromptReview'
import { PendingWritingContext, type Preview } from './usePendingWriting'
import { PromptTextActions } from './PromptTextActions'
import './pendingWritingNotice.css'

function sourceOf(review: PromptReview) {
  const profile = review.writing?.profile
  return profile?.mode === 'builtin' ? '总表内置规范' : profile?.source || '批量写词'
}

export function PendingWritingNotice({ preview: { review, issue }, open }: { preview: Preview; open: () => void }) {
  if (!review && !issue) return null
  return <div className="pending-writing-notice" aria-live="polite">
    <IconWriting size={18} aria-hidden />
    {review ? <>
      <strong className="rewrite-pending">候选提示词 · {review.changed.length} 项待审核</strong>
      <span>{sourceOf(review)} · 尚未替换资产卡原文</span>
    </> : <span role="alert">{issue}</span>}
    <button type="button" onClick={open}>{review ? '查看候选提示词' : '打开写词审核'}</button>
  </div>
}

export function PendingCardPrompt({ assetId }: { assetId: string }) {
  const { review } = useContext(PendingWritingContext)
  const change = review?.changed.find(row => row.asset.id === assetId)
  if (!review || !change) return null
  const body = promptChangeForCard(change)
  return <details className="pending-card-prompt">
    <summary>查看候选提示词 · {sourceOf(review)} · 待审核</summary>
    <div className="drama-writing-field-heading">
      <strong>候选原文</strong><PromptTextActions label="候选原文" text={body} />
    </div>
    <p>{body}</p>
    {change.editPrompt && change.editPrompt !== change.prompt && <>
      <div className="drama-writing-field-heading">
        <strong>参考图编辑词</strong><PromptTextActions label="候选参考图编辑词" text={change.editPrompt} />
      </div>
      <p>{change.editPrompt}</p>
    </>}
    <small>这版尚未应用。返回资产库，点「查看候选提示词」即可对比并采纳。</small>
  </details>
}
