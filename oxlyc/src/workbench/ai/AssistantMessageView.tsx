// 助手消息 / 用户消息的「单一渲染真相源」（P1）：创作助手与画布助手共用这两个组件，
// 保证两边「发言」长得完全一致——左对齐·一行 oxlyc 身份·真 markdown·token 字号·极简状态标。
// 纯展示组件：各面板把自己的状态模型（创作 message.status / 画布「处理中...」哨兵）映射成下面的 props。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerStopFilled } from '@tabler/icons-react'
import { OxlycLoadingMark, OxlycLogoMark, OxlycWordmark } from '../../design'
import { cn } from '../../utils/cn'
import { OxlycMarkdown } from '../common/OxlycMarkdown'
import { AiReplyActionButton } from './AiReplyActionButton'
import { AttachmentRail } from './composer/AttachmentRail'
import type { ComposerAttachment } from './composer/composerAttachmentTypes'

/** 一行轻身份：真 brand logo mark + 「oxlyc」名。两个助手共用，是「同一个 oxlyc」的锚。
 *  export 供恢复卡等同样「以 oxlyc 身份发言」的组件复用（统一 logo+文字规则，单一真相源 P1）。 */
export function OxlycIdentityRow(): React.JSX.Element {
  return (
    <div className={cn('flex items-center gap-1.5 mb-1')} data-assistant-identity="true">
      <OxlycLogoMark size={16} />
      <OxlycWordmark fontSize={12} className="text-oxlyc-ink-60" />
    </div>
  )
}

/** 流式吐字的三点动画（统一两面板）。 */
function StreamingDots(): React.JSX.Element {
  return (
    <span className={cn('inline-flex gap-1 mt-1.5')} aria-hidden data-streaming-dots="true">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={cn('block w-1 h-1 rounded-full bg-oxlyc-ink-40 animate-pulse')}
          style={{ animationDelay: `${i * 150}ms` }}
        />
      ))}
    </span>
  )
}

export type AssistantMessageViewProps = {
  content: string
  attachments?: ComposerAttachment[]
  /** 流式中（等首 token 或吐字）。无 content 时显示 loading mark + pendingLabel；有 content 时显示 markdown + 三点。 */
  streaming?: boolean
  /** 等首 token 时的状态文字（创作侧 pending 的 content）。 */
  pendingLabel?: string
  /** 用户主动「停止」第三态（中性「已停止」，非错误样式）。 */
  cancelled?: boolean
}

/** 助手发言（左对齐·无气泡填充·身份行 + markdown 正文 + 极简状态标）。
 *  memo（P0 流式卡顿）：done 消息的 props 全部引用稳定（primitives + message.* 稳定身份），
 *  流式吐字时整列表重渲只有「正在吐字那条」真变 → 历史气泡被 memo 跳过，不再陪绑重渲+重 parse。 */
export const AssistantMessageView = React.memo(function AssistantMessageView({
  content,
  attachments,
  streaming = false,
  pendingLabel,
  cancelled = false,
}: AssistantMessageViewProps): React.JSX.Element {
  const { t } = useTranslation()
  const hasContent = content.trim().length > 0
  return (
    <div className={cn('self-start min-w-0 w-full max-w-full shrink-0 overflow-visible')} data-role="assistant">
      <OxlycIdentityRow />
      {attachments?.length ? <AttachmentRail attachments={attachments} readOnly className={cn('mb-1.5')} /> : null}
      {streaming && !hasContent ? (
        <div className={cn('flex min-w-0 max-w-full items-start gap-2 select-none')} role="status" aria-live="polite">
          <span className="mt-0.5 shrink-0" aria-hidden="true">
            <OxlycLoadingMark size={14} label={t('creationAi.assistantMessage.processing')} />
          </span>
          {pendingLabel ? (
            <span className={cn('min-w-0 flex-1 line-clamp-2 break-words [overflow-wrap:anywhere] select-none text-body-sm text-oxlyc-ink-60 leading-snug')}>{pendingLabel}</span>
          ) : null}
        </div>
      ) : (
        <OxlycMarkdown compact>{content}</OxlycMarkdown>
      )}
      {streaming && hasContent ? <StreamingDots /> : null}
      {cancelled ? (
        <span className={cn('mt-1.5 inline-flex items-center gap-1 text-micro text-oxlyc-ink-40')}>
          <IconPlayerStopFilled size={11} />
          {t('creationAi.assistantMessage.stopped')}
        </span>
      ) : null}
      {!streaming && !cancelled && hasContent ? <AiReplyActionButton content={content} /> : null}
    </div>
  )
})

export type UserMessageBubbleProps = {
  content: string
  attachments?: ComposerAttachment[]
}

/** 用户消息（右对齐 ink-05 气泡，两面板一致）。memo：内容固定，流式重渲时整列表跳过。 */
export const UserMessageBubble = React.memo(function UserMessageBubble({
  content,
  attachments,
}: UserMessageBubbleProps): React.JSX.Element {
  return (
    <div
      className={cn(
        'self-end min-w-0 max-w-[88%] shrink-0 overflow-visible py-2 px-3 rounded-oxlyc rounded-br-[4px]',
        'bg-oxlyc-ink-05 text-oxlyc-ink text-body-sm leading-[1.55] whitespace-pre-wrap break-words [overflow-wrap:anywhere]',
      )}
      data-role="user"
    >
      {attachments?.length ? <AttachmentRail attachments={attachments} readOnly className={cn('mb-1.5')} /> : null}
      {content}
    </div>
  )
})
