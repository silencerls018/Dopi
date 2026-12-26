import React from 'react'
import type { Components } from 'react-markdown'
import { canvasNodeText } from '../../../../electron/capabilityCore/canvasNodeText'
import { IconArrowUpRight, IconCheck, IconChevronRight, IconFileText, IconFolder, IconLoader2,
  IconMovie, IconMusic, IconPhoto, IconPlayerStopFilled, IconAlertCircle } from '@tabler/icons-react'
import { deliveredCanvasFile, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../../../electron/shared/canvasAttachments'
import { CANVAS_FILE_PREFIX } from '../../../../electron/shared/assistantFiles'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../../../../electron/shared/canvasCreativeSkills'
import { DRAMA_ANALYSIS_TOOL, DRAMA_OPEN_EVENT, dramaLibraryLink, dramaPromptPreviewLink, readDramaLibraryLink } from '../../../../electron/shared/dramaAnalysisTool'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { AssetThumbnail } from '../../../media/AssetThumbnail'
import { WorkActivityMark } from '../../../ui/animation/WorkActivityMark'
import { AiReplyActionButton } from '../../ai/AiReplyActionButton'
import { OxlycIdentityRow } from '../../ai/AssistantMessageView'
import { AttachmentRail } from '../../ai/composer/AttachmentRail'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { OxlycMarkdown } from '../../common/OxlycMarkdown'
import { MarkdownCodeBlock } from '../../common/MarkdownCodeBlock'
import { assistantFileRemarkPlugin } from '../../common/assistantFilePaths'
import { CanvasAssistantFile } from './CanvasAssistantFile'
import { CanvasPendingFile } from './CanvasPendingFile'
import { pendingCanvasFiles } from '../agent/canvasPendingFiles'
import { CanvasAssistantImage } from './CanvasAssistantImage'
import { CanvasWritingChoice } from './CanvasWritingChoice'
import { ShotBlockingPlanNotice } from './ShotBlockingPlanNotice'
import { CanvasScriptNotice } from './CanvasScriptNotice'
import { CANVAS_EDITION } from '../../../canvasEdition'
import { DramaAnalysisDelivery } from './DramaAnalysisDelivery'
import { shotQuestionSpec } from '../agent/pendingShotModelQuestion'
import { requestCanvasChatFocusAfterSwitch } from './useCanvasChatFocus'
import { switchProjectCanvas, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canvasToolReply, incompleteCanvasReply } from '../agent/canvasToolReply'
import { isCanvasWritingQuestion } from '../agent/canvasChatMessages'
import { canvasPromptRemarkPlugin } from '../agent/canvasPromptBlocks'
import { canvasWriterConflictMessage } from '../agent/canvasWriterConflictMessage'
import { observeDeferredNodeMediaVisibility } from '../nodes/deferredNodeMediaQueue'
import { activateCanvasChatReference, canvasReferenceAliases, canvasReferenceHref, canvasReferenceKey, canvasReferenceRemarkPlugin,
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

function locate(target: ResolvedCanvasChatReference) {
  const project = useProjectCanvasStore.getState()
  const activeProjectId = getDesktopActiveProjectId() || project.projectId
  if (activeProjectId !== project.projectId) return
  activateCanvasChatReference(target, project, switchProjectCanvas, (reference, switched) => {
    if (switched) requestCanvasChatFocusAfterSwitch(reference)
    else window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, { detail: reference }))
  })
}

function ReferenceChip({ target, children }: { target: ResolvedCanvasChatReference; children?: React.ReactNode }): JSX.Element {
  return <button type="button" className="canvas-chat__reference" disabled={!!target.unavailable}
    title={target.unavailable ? `${target.label} · ${target.unavailable}` : `在${target.destinationCanvasName || '当前画布'}定位：${target.label}`}
    aria-label={target.unavailable ? `${target.label}，${target.unavailable}` : `定位 ${target.label}${target.destinationCanvasName ? `，${target.destinationCanvasName}` : ''}`}
    data-reference-id={target.reference.id} data-reference-kind={target.reference.kind} onClick={() => locate(target)}>
    {referenceIcon(target)}<span>{children || target.label}</span>
  </button>
}

const resourceRead = (activity: CanvasChatActivity) =>
  activity.toolName === CANVAS_CHAT_ATTACHMENT_TOOL || activity.toolName === CANVAS_CREATIVE_SKILL_TOOL

// Group identical adjacent read failures for display only. Keep the full audit and counts.
function activityRows(activities: CanvasChatActivity[]) {
  const rows: { activity: CanvasChatActivity; count: number }[] = []
  for (const activity of activities) {
    const last = rows.at(-1)
    if (last && resourceRead(activity) && activity.status === 'error' && last.activity.status === 'error'
      && activity.message && activity.message === last.activity.message && activity.toolName === last.activity.toolName
      && activity.label === last.activity.label && !activity.references?.length && !last.activity.references?.length) {
      last.count++
    } else rows.push({ activity, count: 1 })
  }
  return rows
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
  const previewRef = React.useRef<HTMLSpanElement>(null)
  const [visibleUrl, setVisibleUrl] = React.useState<string>()
  // Native image lazy loading alone would still queue previews for the entire chat history.
  React.useEffect(() => {
    if (!mediaUrl) return
    return observeDeferredNodeMediaVisibility(previewRef.current, () => setVisibleUrl(mediaUrl))
  }, [mediaUrl])
  const liveStatus = target.node?.status === 'running' || target.node?.status === 'queued' ? '生成中 · 定位画布'
    : target.node?.status === 'error' ? '生成未完成 · 查看节点' : target.node?.status === 'recoverable' ? '待恢复 · 查看节点' : ''
  const label = target.unavailable || (target.destinationCanvasName && `前往 ${target.destinationCanvasName} · ${target.group ? '定位整组' : '定位节点'}`) || liveStatus || (target.group ? `${target.nodeIds.length} 个节点 · 定位整组`
    : result?.type === 'image' ? '图片 · 定位画布' : result?.type === 'video' ? '视频 · 定位画布'
      : result?.type === 'audio' ? '音频 · 定位画布' : '文件 · 定位画布')
  const previewText = target.node?.kind === 'text' ? canvasNodeText(target.node) : result?.text
  return <button type="button" className="canvas-chat__result" disabled={!!target.unavailable}
    title={target.unavailable ? `${target.label} · ${target.unavailable}` : `定位${target.destinationCanvasName || '当前画布'}的${target.group ? '分组' : '节点'}：${target.label}`}
    aria-label={`${target.unavailable ? '' : '定位 '}${target.label}${target.unavailable || target.destinationCanvasName ? `，${target.unavailable || target.destinationCanvasName}` : ''}`}
    data-reference-id={target.reference.id} data-reference-kind={target.reference.kind} onClick={() => locate(target)}>
    <span ref={previewRef} className="canvas-chat__result-preview" aria-hidden="true">
      {media && mediaUrl ? <AssetThumbnail url={mediaUrl} profile="browserLarge" active={visibleUrl === mediaUrl}
        kind={media.url ? media.type as 'image' | 'video' : 'image'}
        fallbackUrl={media.thumbnailUrl} className="canvas-chat__thumbnail" failureLabel="预览不可用" pendingLabel="加载预览…" />
        : previewText ? <span className="canvas-chat__text-preview">{previewText.slice(0, 130)}</span>
          : referenceIcon(target, target.group ? 26 : 23)}
      {media?.type === 'video' ? <span className="canvas-chat__media-type"><IconMovie size={14} /></span> : null}
    </span>
    <span className="canvas-chat__result-description"><strong>{target.label}</strong><span>{label}</span></span>
    {!target.unavailable ? <IconArrowUpRight className="canvas-chat__result-arrow" size={14} aria-hidden="true" /> : null}
  </button>
}

const MemoizedReferenceCard = React.memo(ReferenceCard)

const ActivitySteps = React.memo(function ActivitySteps({ activities, pending, byHref }: {
  activities: CanvasChatActivity[]; pending: boolean; byHref: ReadonlyMap<string, ResolvedCanvasChatReference>
}) {
  return <ol>{activityRows(activities).map(({ activity, count }) => {
    const state = activityState(activity, pending)
    return <li key={activity.id} data-state={state.state}>
      <state.Icon className={state.state === 'running' ? 'canvas-chat__spin' : undefined} size={14} aria-hidden="true" />
      <div><div className="canvas-chat__activity-heading"><span>{activity.label}{count > 1 && ` × ${count}`}</span><small>{state.label}</small></div>
        {activity.message ? <p>{activity.message}</p> : null}
        {activity.references?.length ? <div className="canvas-chat__step-references">{activity.references.map(reference => {
          const target = byHref.get(canvasReferenceHref(reference))
          return target ? <ReferenceChip key={canvasReferenceKey(reference)} target={target} /> : null
        })}</div> : null}
      </div>
    </li>
  })}</ol>
})

function completedDramaReceipt(message?: string) {
  const progress = /^已交稿 (\d+) \/ (\d+) 段(?:$| · )/u.exec(message ?? '')
  return !!progress && Number(progress[2]) > 0 && progress[1] === progress[2]
}

// The provider can remain connected without sending a terminal event. A quiet
// stream is not evidence that a job failed or permission to submit it again.
function ReplyWaitHint({ message }: { message: WorkbenchAiMessage }) {
  const [quiet, setQuiet] = React.useState<WorkbenchAiMessage>()
  React.useEffect(() => {
    if (quiet === message) return
    const timer = window.setTimeout(() => setQuiet(message), 120_000)
    return () => window.clearTimeout(timer)
  }, [message, quiet])
  return quiet === message ? <div role="status" className="canvas-chat__notice">两分钟没有新内容，仍在等待回复。可以停止本轮，重试前请先核对任务进度。</div> : null
}

// Older hosts saved a name-only notice for large catalogs. Never infer a skill ID from that text.
function legacyWritingNotice(activity: CanvasChatActivity) {
  return activity.kind === 'notice' && activity.status === 'done' &&
    (activity.toolName === DRAMA_ANALYSIS_TOOL || activity.toolName === ASSET_PROMPT_REWRITE_TOOL) &&
    activity.message?.startsWith('全剧资产使用哪套写词规则？') && activity.message.includes('。请回复名称')
}

function WritingReplyDetails({ children }: { children: React.ReactNode }) {
  const [expanded, setExpanded] = React.useState(false)
  return <details className="writing-choice__history" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>查看助手原回复</summary>
    {expanded && children}
  </details>
}

export const CanvasAssistantMessage = React.memo(function CanvasAssistantMessage({ message, projectId, canvasId, roleId, threadId, request, pendingLabel, onQuestionReply, onQuestionFreeText, activeShotQuestionId, onRetry, attachmentReply, compact, questionLast }: {
  message: WorkbenchAiMessage; projectId: string; canvasId: string; pendingLabel?: string
  roleId?: string
  threadId?: string
  request?: WorkbenchAiMessage['canvasRequest']
  onQuestionReply?: (messageId: string, questionId: string, optionId: string) => void
  onQuestionFreeText?: () => void
  activeShotQuestionId?: string
  onRetry?: (messageId: string) => void
  attachmentReply?: boolean
  compact?: boolean
  questionLast?: boolean
}): JSX.Element {
  const pending = message.status === 'pending' || message.status === 'streaming'
  const readAttachmentOnly = attachmentReply && !pending &&
    (message.canvasActivity ?? []).every(resourceRead)
  const [allResults, setAllResults] = React.useState(false)
  const activities = React.useMemo(() => (message.canvasActivity || []).filter(activity => !activity.kind), [message.canvasActivity])
  // File actions come from completed host writes and survive an empty or interrupted final answer.
  const deliveredFiles = React.useMemo(() => new Set(activities.flatMap(activity => {
    const file = deliveredCanvasFile(activity)
    return file?.projectId === projectId ? [CANVAS_FILE_PREFIX + file.fileName] : []
  })), [activities, projectId])
  const drafts = React.useMemo(() => pendingCanvasFiles(activities, projectId, canvasId), [activities, projectId, canvasId])
  const draftOwner = !pending && roleId && threadId ? { roleId, threadId } : undefined
  const dramaReceipts = activities.filter(activity => activity.toolName === DRAMA_ANALYSIS_TOOL && activity.status === 'done' && activity.dramaTaskId)
  const taskId = dramaReceipts.at(-1)?.dramaTaskId
  const publishedTaskId = dramaReceipts.at(-1)?.dramaPublished ? taskId : undefined
  const libraryTask = publishedTaskId ? undefined : taskId
  const deliveries = new Map(dramaReceipts.filter(activity => completedDramaReceipt(activity.message))
    .map(activity => [activity.dramaTaskId!, activity.message!]))
  const notices = (message.canvasActivity || []).filter(activity => activity.kind === 'notice')
  const questions = (message.canvasActivity || []).filter(activity => activity.kind === 'question' && activity.question)
  const hasWritingCard = questions.some(isCanvasWritingQuestion)
  const showReplyFirst = questionLast || (!compact && hasWritingCard)
  const references = React.useMemo(() => uniqueCanvasReferences([
    ...(message.canvasReferences || []), ...(message.canvasActivity || []).flatMap(activity => activity.status === 'done' && !activity.kind ? activity.references || [] : []),
  ]), [message.canvasReferences, message.canvasActivity])
  const stepReferences = React.useMemo(() => uniqueCanvasReferences([
    ...references, ...(message.canvasActivity || []).flatMap(activity => activity.status === 'error' ? activity.references || [] : []),
  ]), [references, message.canvasActivity])
  const hasOtherCanvas = stepReferences.some(ref => ref.projectId === projectId && ref.canvasId !== canvasId)
  const canvases = useProjectCanvasStore(state => hasOtherCanvas && state.projectId === projectId ? state.canvases : undefined)
  const selectReferences = React.useMemo(() => createCanvasChatReferenceSelector(stepReferences, { projectId, canvasId }, canvases),
    [stepReferences, projectId, canvasId, canvases])
  const steps = useGenerationCanvasStore(selectReferences)
  const byHref = React.useMemo(() => new Map(steps.map(target => [canvasReferenceHref(target.reference), target])), [steps])
  const resolved = React.useMemo(() => references.flatMap(reference => byHref.get(canvasReferenceHref(reference)) ?? []), [references, byHref])
  const remarkPlugins = React.useMemo(() => resolved.length
    ? [canvasPromptRemarkPlugin, assistantFileRemarkPlugin, canvasReferenceRemarkPlugin(canvasReferenceAliases(resolved))]
    : [canvasPromptRemarkPlugin, assistantFileRemarkPlugin], [resolved])
  const components = React.useMemo<Components>(() => ({
    pre: ({ node, ...props }) => {
      const code = node?.children[0]
      const classes = code?.type === 'element' ? code.properties.className : undefined
      return <MarkdownCodeBlock {...props} className="my-1" prompt={Array.isArray(classes) && classes.includes('language-prompt')} />
    },
    img: ({ node, src, alt, title }) => {
      const path = node?.properties['data-assistant-image']
      if (typeof path === 'string') return <CanvasAssistantImage key={JSON.stringify([projectId, path])}
        projectId={projectId} path={path} alt={alt || ''} linked={node?.properties['data-assistant-linked'] === 'true'} />
      if (typeof src === 'string' && /^https?:\/\//i.test(src)) return <img className="canvas-chat__inline-image"
        src={src} alt={alt || '图片'} title={title} loading="lazy" decoding="async" />
      return <span className="canvas-chat__image-fallback">{alt || '图片'} · 图片预览不可用</span>
    },
    a: ({ node, children, href, ...props }) => {
      const filePath = node?.properties['data-assistant-path']
      if (typeof filePath === 'string' && (deliveredFiles.has(filePath.replaceAll('\\', '/')) ||
        drafts.some(({ file }) => file.fileName === filePath.split(/[\\/]/).at(-1)))) return <>{children}</>
      if (typeof filePath === 'string') return <CanvasAssistantFile projectId={projectId} path={filePath} />
      const target = href ? byHref.get(href) : undefined
      const drama = readDramaLibraryLink(href, projectId)
      if (drama) {
        const detail = publishedTaskId && drama.taskId === publishedTaskId ? { projectId } : drama
        return <button type="button" className="text-oxlyc-accent underline" onClick={() => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail }))}>{children}</button>
      }
      return target ? <ReferenceChip target={target}>{children}</ReferenceChip>
        : <a {...props} href={href} className="text-oxlyc-accent underline underline-offset-2 [overflow-wrap:anywhere]" target="_blank" rel="noreferrer">{children}</a>
    },
  }), [byHref, projectId, publishedTaskId, deliveredFiles, drafts])
  const activeActivity = pending ? [...activities].reverse().find(activity => activity.status === 'running') : undefined
  const errors = activities.filter(activity => activity.status === 'error').length
  const blocked = [...new Set(activities.flatMap(step => step.blockedByDopi && step.status === 'error' && step.message &&
    !(draftOwner && drafts.some(({ file }) => file.id === step.pendingFile?.id)) ? [step.message] : []))]
  const unreturned = message.status === 'error' && message.content.trim() === incompleteCanvasReply
  const scopeHint = request?.independent
    ? '独立任务未读取画布。请贴原文或指定节点。'
    : '助手没返回正文，请核对执行记录后重发。'
  const shown = allResults ? resolved : resolved.slice(0, 6)
  const writerConflict = message.status === 'error' ? canvasWriterConflictMessage(message.content) : undefined
  const reply = React.useMemo(() => canvasToolReply(writerConflict ?? message.content, pending), [message.content, pending, writerConflict])
  // Render long model echoes only on demand. A reply mentioning the catalog
  // can also contain guidance the user needs to recover from a previous turn.
  const hasLegacyCatalog = notices.some(legacyWritingNotice)
  const foldWritingText = (hasWritingCard || hasLegacyCatalog) && !taskId && !resolved.length && !message.truncated &&
    !message.attachments?.length && !activities.some(a => a.promptPreview || a.cardPromptSaved) &&
    message.status !== 'error' && message.status !== 'cancelled' && !reply.unfinished
  // A recovered parameter error may precede a successful choice even in a
  // completed turn. Keep its step in the activity log, not in the picker.
  const toolNarration = foldWritingText && /\b(?:attachmentId|promptSkill|writing_skill_required|userQuote)\b|\btarget\s*(?:字段|参数)/u.test(reply.text)
  const hasContent = !toolNarration && !!reply.text.trim()
  const waitingForReply = pending && !hasContent && !activities.length && !questions.length
  const incomplete = reply.unfinished && !pending && message.status !== 'cancelled'
  const foldQuestionReply = !hasWritingCard && questions.length === 1 && !!questions[0].question?.answer && !resolved.length && !taskId
    && !incomplete && !errors && !message.truncated && message.status !== 'error' && message.status !== 'cancelled'
  const replyBody = hasContent && !unreturned && <div className="canvas-chat__body"><OxlycMarkdown compact components={components} remarkPlugins={remarkPlugins}>{reply.text}</OxlycMarkdown></div>
  return <article className="canvas-chat__message" data-role="assistant" data-message-id={message.id}>
    {!compact && <OxlycIdentityRow />}
    {message.truncated && <div className="canvas-chat__notice" role="note">回复达到长度上限，以下内容不完整。请核对进度后再继续。</div>}
    {pending && !questions.length && <ReplyWaitHint message={message} />}
    {Array.from(deliveries, ([id, receipt]) => <DramaAnalysisDelivery key={id} projectId={projectId} taskId={id} receipt={receipt}/>)}
    {activities.some(activity => activity.promptPreview) && !reply.text.includes(dramaPromptPreviewLink(projectId)) &&
      <button type="button" className="canvas-chat__question-custom" onClick={() => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId, openRewrite: true } }))}>查看候选提示词</button>}
    {taskId && !reply.text.includes(dramaLibraryLink(projectId, libraryTask)) &&
      <button type="button" className="canvas-chat__question-custom" onClick={() => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId, taskId: libraryTask } }))}>打开全剧资产库</button>}
    {message.attachments?.length ? <AttachmentRail attachments={message.attachments} readOnly /> : null}
    {blocked.length ? <div className="canvas-chat__notice canvas-chat__scope-notice" role="note">
      <strong>Dopi 操作提示</strong>
      {blocked.map(reason => <p key={reason}>{reason}</p>)}
    </div> : unreturned && <div className="canvas-chat__notice canvas-chat__scope-notice" role="note">{scopeHint}</div>}
    {notices.map(notice => notice.scriptReceipt && !CANVAS_EDITION
      ? <CanvasScriptNotice key={notice.id} projectId={projectId} receipt={notice.scriptReceipt} label={notice.label} />
      : legacyWritingNotice(notice) ? (hasWritingCard ? null :
      <details key={notice.id} className="canvas-chat__notice writing-choice__history">
        <summary>查看旧版写词选项</summary>
        <p>{notice.message?.replace('？', '？\n').replaceAll('、', '\n').replace('。请回复名称', '\n请回复名称')}</p>
      </details>) : notice.shotBlockingPlan ? <ShotBlockingPlanNotice key={notice.id} plan={notice.shotBlockingPlan}/> : <div key={notice.id} className="canvas-chat__notice" role="note" aria-label={notice.label}>
      <strong>{notice.label}</strong><p>{notice.message}</p>
    </div>)}
    {showReplyFirst && !foldQuestionReply && !foldWritingText && replyBody}
    {questions.map(activity => {
      const question = activity.question!
      const origin = question.originCanvasId ?? question.directionCanvasId
      const canAnswer = !!onQuestionReply && (!origin || origin === canvasId)
      if (isCanvasWritingQuestion(activity)) return <CanvasWritingChoice key={question.id} question={question} disabled={!canAnswer}
        choose={optionId => onQuestionReply?.(message.id, question.id, optionId)} />
      const selected = question.options.find(option => option.id === question.answer)
      if (selected) return <section key={question.id} className="canvas-chat__answered" aria-label={question.prompt}>
        <details>
          <summary><IconCheck size={15} aria-hidden="true" /><span>已选择：{selected.label}</span><IconChevronRight size={13} aria-hidden="true" /></summary>
          <div className="canvas-chat__answer-details">
            <p>{question.prompt}</p>
            {selected.value !== selected.label && <p>{selected.value}</p>}
            {foldQuestionReply && replyBody}
          </div>
        </details>
      </section>
      if (shotQuestionSpec(question)) return question.id === activeShotQuestionId ? null : <p key={question.id}>{question.prompt}</p>
      return <section key={question.id} className="canvas-chat__question" aria-label={question.prompt}>
        <p>{question.prompt}</p>
        <div className="canvas-chat__question-options">{question.options.map(option => <button key={option.id} type="button"
          disabled={!canAnswer}
          onClick={() => onQuestionReply?.(message.id, question.id, option.id)}>{option.label}</button>)}</div>
        {!compact && <small>也可以在输入框中补充你的想法。</small>}
        {canAnswer && onQuestionFreeText ? <button type="button" className="canvas-chat__question-custom" onClick={onQuestionFreeText}>自己补充</button> : null}
      </section>
    })}
    {activeActivity || waitingForReply ? <div className="canvas-chat__waiting" role="status" aria-live="polite">
      <span className="inline-flex shrink-0" aria-hidden="true"><WorkActivityMark size={18} fallbackSize={14} /></span>
      <span>{!activeActivity ? pendingLabel || '正在处理…'
        : activeActivity.toolName === 'oxlyc_generate' ? '正在生成素材，结果会自动放到画布…' : `${activeActivity.label}中…`}</span>
    </div> : null}
    {activities.length && (!compact || errors || activities.some(step => step.status !== 'done') || (!hasContent && !questions.length && !resolved.length)) ? <details className="canvas-chat__activity">
      <summary><IconChevronRight className="canvas-chat__activity-chevron" size={14} aria-hidden="true" />
        {!activeActivity && errors > 0 ? <IconAlertCircle size={13} aria-hidden="true" /> : null}
        <span>执行过程 <span className="canvas-chat__step-count">· {activities.length} 步</span></span>
        <span className="canvas-chat__process-state" data-error={errors > 0}>{activeActivity ? '进行中' : errors ? `${errors} 次失败` : '查看详情'}</span>
      </summary>
      <ActivitySteps activities={activities} pending={pending} byHref={byHref} />
    </details> : null}
    {foldWritingText && hasContent && !pending && <WritingReplyDetails>{replyBody}</WritingReplyDetails>}
    {!showReplyFirst && !foldQuestionReply && !foldWritingText && replyBody}
    {deliveredFiles.size > 0 && <div className="mt-2 flex flex-wrap gap-2">
      {Array.from(deliveredFiles, path => <CanvasAssistantFile key={path} projectId={projectId} path={path} />)}
    </div>}
    {draftOwner && drafts.map(({ file, reason }) => <CanvasPendingFile
      key={JSON.stringify([projectId, canvasId, roleId, threadId, file.id])}
      file={file} reason={reason} {...draftOwner} messageId={message.id} />)}
    {incomplete && <p>{incompleteCanvasReply}</p>}
    {resolved.length ? <section className="canvas-chat__results" aria-label="本轮画布结果">
      <div className="canvas-chat__results-heading"><span>画布结果 <span>· {resolved.length}</span></span></div>
      <div className="canvas-chat__result-grid">{shown.map(target => <MemoizedReferenceCard key={canvasReferenceKey(target.reference)} target={target} />)}</div>
      {resolved.length > 6 ? <button className="canvas-chat__show-more" type="button" aria-expanded={allResults} onClick={() => setAllResults(value => !value)}>
        {allResults ? '收起结果' : `查看其余 ${resolved.length - 6} 项`}</button> : null}
    </section> : null}
    <div className="canvas-chat__footer">
      {pending && hasContent ? <span className="canvas-chat__live" role="status">正在回复…</span> : null}
      {message.status === 'cancelled' ? <span className="canvas-chat__stopped"><IconPlayerStopFilled size={11} />已停止</span> : null}
      {incomplete || message.status === 'error' ? <span className="canvas-chat__error"><IconAlertCircle size={12} />本轮未完成</span> : null}
      {onRetry && (incomplete || message.status === 'error' || !!readAttachmentOnly) && <button type="button" className="canvas-chat__question-custom" onClick={() => onRetry(message.id)}>{writerConflict ? '在当前对话重试' : '重发原消息'}</button>}
      {!compact && !pending && hasContent && !foldQuestionReply && !foldWritingText ? <AiReplyActionButton content={reply.text} /> : null}
    </div>
  </article>
})
