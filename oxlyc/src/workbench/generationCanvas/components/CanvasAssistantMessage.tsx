import React from 'react'
import type { Components } from 'react-markdown'
import { IconArrowUpRight, IconCheck, IconChevronRight, IconFileText, IconFolder, IconLoader2,
  IconMovie, IconMusic, IconPhoto, IconPlayerStopFilled, IconAlertCircle } from '@tabler/icons-react'
import type { CanvasChatActivity, CanvasChatReference } from '../../../../electron/shared/canvasChat'
import { DRAMA_ANALYSIS_TOOL, DRAMA_OPEN_EVENT, dramaLibraryLink, readDramaLibraryLink } from '../../../../electron/shared/dramaAnalysisTool'
import { OxlycLoadingMark } from '../../../design'
import { AssetThumbnail } from '../../../media/AssetThumbnail'
import { AiReplyActionButton } from '../../ai/AiReplyActionButton'
import { OxlycIdentityRow } from '../../ai/AssistantMessageView'
import { AttachmentRail } from '../../ai/composer/AttachmentRail'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { OxlycMarkdown } from '../../common/OxlycMarkdown'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canvasReferenceAliases, canvasReferenceHref, canvasReferenceKey, canvasReferenceRemarkPlugin,
  FOCUS_CANVAS_CHAT_REFERENCE_EVENT, createCanvasChatReferenceSelector, uniqueCanvasReferences,
  type ResolvedCanvasChatReference } from '../agent/canvasChatReferences'
import '../styles/canvasAssistantMessage.css'

function referenceIcon(target: ResolvedCanvasChatReference, size = 15) {
  if (target.reference.kind === 'group') return <IconFolder size={size} />
  const type = target.node?.result?.type || target.node?.kind
  if (type === 'image' || type === 'character' || type === 'scene' || type === 'keyframe') return <IconPhoto size={size} />
  if (type === 'video') return <IconMovie size={size} />
  if (type === 'audio') return <IconMusic size={size} />
  return <IconFileText size={size} />
}

function locate(reference: CanvasChatReference) {
  window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, { detail: reference }))
}

function ReferenceChip({ target, children }: { target: ResolvedCanvasChatReference; children?: React.ReactNode }): JSX.Element {
  return <button type="button" className="canvas-chat__reference" disabled={!!target.unavailable}
    title={target.unavailable ? `${target.label} · ${target.unavailable}` : `在画布上定位：${target.label}`}
    aria-label={target.unavailable ? `${target.label}，${target.unavailable}` : `定位 ${target.label}`}
    data-reference-id={target.reference.id} data-reference-kind={target.reference.kind} onClick={() => locate(target.reference)}>
    {referenceIcon(target)}<span>{children || target.label}</span>
  </button>
}

function activityState(activity: CanvasChatActivity, pending: boolean) {
  // A closed/reloaded reply cannot truthfully claim a still-running tool finished.
  if (activity.status === 'running' && !pending) return { label: '未确认完成', Icon: IconAlertCircle, state: 'interrupted' }
  switch (activity.status) {
    case 'running': return { label: '进行中', Icon: IconLoader2, state: 'running' }
    case 'error': return { label: '未完成', Icon: IconAlertCircle, state: 'error' }
    case 'cancelled': return { label: '已停止', Icon: IconPlayerStopFilled, state: 'cancelled' }
    default: return { label: '已完成', Icon: IconCheck, state: 'done' }
  }
}

function ReferenceCard({ target }: { target: ResolvedCanvasChatReference }): JSX.Element {
  const result = target.node?.result
  const media = result?.type === 'image' || result?.type === 'video' ? result : undefined
  const mediaUrl = media?.url || media?.thumbnailUrl
  const liveStatus = target.node?.status === 'running' || target.node?.status === 'queued' ? '生成中 · 定位画布'
    : target.node?.status === 'error' ? '生成未完成 · 查看节点' : target.node?.status === 'recoverable' ? '待恢复 · 查看节点' : ''
  const label = target.unavailable || liveStatus || (target.group ? `${target.nodeIds.length} 个节点 · 定位整组`
    : result?.type === 'image' ? '图片 · 定位画布' : result?.type === 'video' ? '视频 · 定位画布'
      : result?.type === 'audio' ? '音频 · 定位画布' : '文件 · 定位画布')
  const previewText = target.node?.result?.text || (target.node?.kind === 'text' ? target.node.prompt : '')
  return <button type="button" className="canvas-chat__result" disabled={!!target.unavailable}
    title={target.unavailable ? `${target.label} · ${target.unavailable}` : `定位当前${target.group ? '分组' : '节点'}：${target.label}`}
    aria-label={`${target.unavailable ? '' : '定位 '}${target.label}${target.unavailable ? `，${target.unavailable}` : ''}`}
    data-reference-id={target.reference.id} data-reference-kind={target.reference.kind} onClick={() => locate(target.reference)}>
    <span className="canvas-chat__result-preview" aria-hidden="true">
      {media && mediaUrl ? <AssetThumbnail url={mediaUrl} kind={media.url ? media.type as 'image' | 'video' : 'image'}
        fallbackUrl={media.thumbnailUrl} className="canvas-chat__thumbnail" failureLabel="预览不可用" pendingLabel="加载预览…" />
        : previewText ? <span className="canvas-chat__text-preview">{previewText.slice(0, 130)}</span>
          : referenceIcon(target, target.group ? 26 : 23)}
      {media?.type === 'video' ? <span className="canvas-chat__media-type"><IconMovie size={14} /></span> : null}
    </span>
    <span className="canvas-chat__result-description"><strong>{target.label}</strong><span>{label}</span></span>
    {!target.unavailable ? <IconArrowUpRight className="canvas-chat__result-arrow" size={14} aria-hidden="true" /> : null}
  </button>
}

export const CanvasAssistantMessage = React.memo(function CanvasAssistantMessage({ message, projectId, canvasId, pendingLabel, onQuestionReply, onQuestionFreeText }: {
  message: WorkbenchAiMessage; projectId: string; canvasId: string; pendingLabel?: string
  onQuestionReply?: (questionId: string, optionId: string) => void
  onQuestionFreeText?: () => void
}): JSX.Element {
  const pending = message.status === 'pending' || message.status === 'streaming'
  const [allResults, setAllResults] = React.useState(false)
  const activities = (message.canvasActivity || []).filter(activity => !activity.kind)
  const taskId = activities.filter(activity => activity.toolName === DRAMA_ANALYSIS_TOOL && activity.status === 'done' && activity.dramaTaskId).at(-1)?.dramaTaskId
  const notices = (message.canvasActivity || []).filter(activity => activity.kind === 'notice')
  const questions = (message.canvasActivity || []).filter(activity => activity.kind === 'question' && activity.question)
  const references = React.useMemo(() => uniqueCanvasReferences([
    ...(message.canvasReferences || []), ...(message.canvasActivity || []).flatMap(activity => activity.status === 'done' && activity.kind !== 'notice' ? activity.references || [] : []),
  ]), [message.canvasReferences, message.canvasActivity])
  const selectReferences = React.useMemo(() => createCanvasChatReferenceSelector(references, { projectId, canvasId }), [references, projectId, canvasId])
  const resolved = useGenerationCanvasStore(selectReferences)
  const byHref = React.useMemo(() => new Map(resolved.map(target => [canvasReferenceHref(target.reference), target])), [resolved])
  const remarkPlugins = React.useMemo(() => resolved.length ? [canvasReferenceRemarkPlugin(canvasReferenceAliases(resolved))] : [], [resolved])
  const components = React.useMemo<Components>(() => ({ a: ({ node: _node, children, href, ...props }) => {
    const target = href ? byHref.get(href) : undefined
    const drama = readDramaLibraryLink(href, projectId)
    if (drama) return <button type="button" className="text-oxlyc-accent underline" onClick={() => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: drama }))}>{children}</button>
    return target ? <ReferenceChip target={target}>{children}</ReferenceChip>
      : <a {...props} href={href} className="text-oxlyc-accent underline underline-offset-2 [overflow-wrap:anywhere]" target="_blank" rel="noreferrer">{children}</a>
  } }), [byHref, projectId])
  const running = pending && activities.some(activity => activity.status === 'running')
  const activeActivity = pending ? [...activities].reverse().find(activity => activity.status === 'running') : undefined
  const errors = activities.filter(activity => activity.status === 'error').length
  const shown = allResults ? resolved : resolved.slice(0, 6)
  const hasContent = !!message.content.trim()
  return <article className="canvas-chat__message" data-role="assistant" data-message-id={message.id}>
    <OxlycIdentityRow />
    {taskId && !message.content.includes(dramaLibraryLink(projectId, taskId)) &&
      <button type="button" className="canvas-chat__question-custom" onClick={() => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId, taskId } }))}>打开全剧资产库</button>}
    {message.attachments?.length ? <AttachmentRail attachments={message.attachments} readOnly /> : null}
    {notices.map(notice => <div key={notice.id} className="canvas-chat__notice" role="note" aria-label={notice.label}>
      <strong>{notice.label}</strong><p>{notice.message}</p>
    </div>)}
    {questions.map(activity => {
      const question = activity.question!
      const canAnswer = !!onQuestionReply && (!question.directionCanvasId || question.directionCanvasId === canvasId)
      return <section key={question.id} className="canvas-chat__question" aria-label={question.prompt}>
        <p>{question.prompt}</p>
        <div className="canvas-chat__question-options">{question.options.map(option => <button key={option.id} type="button"
          disabled={!!question.answer || !canAnswer} aria-pressed={question.answer === option.id}
          onClick={() => onQuestionReply?.(question.id, option.id)}>{option.label}</button>)}</div>
        <small>{question.answer ? `已选择：${question.options.find(option => option.id === question.answer)?.label}` : '也可以在输入框中补充你的想法。'}</small>
        {!question.answer && canAnswer && onQuestionFreeText ? <button type="button" className="canvas-chat__question-custom" onClick={onQuestionFreeText}>自己补充</button> : null}
      </section>
    })}
    {activeActivity ? <div className="canvas-chat__waiting" role="status" aria-live="polite">
      <OxlycLoadingMark size={14} /><span>{activeActivity.toolName === 'oxlyc_generate' ? '正在生成素材，结果会自动放到画布…' : `${activeActivity.label}中…`}</span>
    </div> : null}
    {activities.length ? <details className="canvas-chat__activity">
      <summary><IconChevronRight className="canvas-chat__activity-chevron" size={14} aria-hidden="true" />
        {running ? <IconLoader2 className="canvas-chat__spin" size={13} aria-hidden="true" /> : errors ? <IconAlertCircle size={13} aria-hidden="true" /> : null}
        <span>执行过程 <span className="canvas-chat__step-count">· {activities.length} 步</span></span>
        <span className="canvas-chat__process-state" data-error={errors > 0}>{running ? '进行中' : errors ? `${errors} 步未完成` : '查看详情'}</span>
      </summary>
      <ol>{activities.map(activity => {
        const state = activityState(activity, pending)
        return <li key={activity.id} data-state={state.state}>
          <state.Icon className={state.state === 'running' ? 'canvas-chat__spin' : undefined} size={14} aria-hidden="true" />
          <div><div className="canvas-chat__activity-heading"><span>{activity.label}</span><small>{state.label}</small></div>
            {activity.message ? <p>{activity.message}</p> : null}
            {activity.references?.length ? <div className="canvas-chat__step-references">{activity.references.map(reference => {
              const target = byHref.get(canvasReferenceHref(reference))
              return target ? <ReferenceChip key={canvasReferenceKey(reference)} target={target} /> : null
            })}</div> : null}
          </div>
        </li>
      })}</ol>
    </details> : null}
    {hasContent ? <div className="canvas-chat__body"><OxlycMarkdown compact components={components} remarkPlugins={remarkPlugins}>{message.content}</OxlycMarkdown></div>
      : pending && !activities.length ? <div className="canvas-chat__waiting" role="status"><OxlycLoadingMark size={14} /><span>{pendingLabel || '正在处理…'}</span></div> : null}
    {resolved.length ? <section className="canvas-chat__results" aria-label="本轮画布结果">
      <div className="canvas-chat__results-heading"><span>画布结果 <span>· {resolved.length}</span></span></div>
      <div className="canvas-chat__result-grid">{shown.map(target => <ReferenceCard key={canvasReferenceKey(target.reference)} target={target} />)}</div>
      {resolved.length > 6 ? <button className="canvas-chat__show-more" type="button" aria-expanded={allResults} onClick={() => setAllResults(value => !value)}>
        {allResults ? '收起结果' : `查看其余 ${resolved.length - 6} 项`}</button> : null}
    </section> : null}
    <div className="canvas-chat__footer">
      {pending && hasContent ? <span className="canvas-chat__live" role="status">正在回复…</span> : null}
      {message.status === 'cancelled' ? <span className="canvas-chat__stopped"><IconPlayerStopFilled size={11} />已停止</span> : null}
      {message.status === 'error' ? <span className="canvas-chat__error"><IconAlertCircle size={12} />本轮未完成</span> : null}
      {!pending && hasContent ? <AiReplyActionButton content={message.content} /> : null}
    </div>
  </article>
})
