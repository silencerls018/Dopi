import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { DisconnectedMentions } from './disconnectedMentions'
import { cn } from '../../utils/cn'
import { IconMusic, IconVideo } from '../../vendor/tablerIcons'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import { ImagePreviewDialog } from '../../media/ImagePreviewDialog'
import { useAssetHoverPreview } from './useAssetHoverPreview'
import { parseDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { findVideoCardImage } from '../../../electron/shared/drama/videoCardSubmission'
import { useDramaVideoReferences } from './useDramaVideoReferences'
import { useProjectCanvasStore } from '../project/projectCanvasStore'

// Missing cards and disconnected files share the warning treatment, but
// only files belong to the editor's "clear disconnected" operation.
function mentionClass(warning: boolean, interactive: boolean) {
  return cn('inline-flex items-center gap-[0.3em] mx-[0.15em] pr-[0.45em] rounded-oxlyc-sm border overflow-hidden',
    warning ? 'border-dashed border-oxlyc-warning bg-oxlyc-warning/10' : 'border-oxlyc-line bg-oxlyc-ink-05',
    interactive ? 'align-[-0.38em] h-[1.7em] cursor-pointer hover:outline hover:outline-2 hover:outline-offset-1 hover:outline-oxlyc-accent'
      : 'align-middle h-[1.5em] my-[0.12em] max-w-[calc(100%-0.3em)] pl-[0.45em] cursor-default')
}

// @ 内联引用 chip 的 nodeview 组件:句中一个 18px 缩略图(样张 v4 .atChip)。
// 单独成文件,让 AssetMentionNode 只导出 Tiptap Node(非组件)——避免 react-refresh/only-export-components 警告。
export default function AssetMentionChip({ node }: NodeViewProps): React.JSX.Element {
  return <AssetMentionDisplay url={String(node.attrs.url || '')} index={Number(node.attrs.index)}
    kind={node.attrs.kind === 'audio' || node.attrs.kind === 'video' ? node.attrs.kind : 'image'}
    label={typeof node.attrs.label === 'string' ? node.attrs.label : undefined} nodeView />
}

/**
 * Shared chip and hover preview for editable and inactive prompts.
 *
 * 标签口径（2026-11-01）：**档案声明了自己的 @ 措辞就用档案的**（6home：图1 / 音频1，
 * 和真正发出去的 @图1 完全同形）；档案没声明的沿用原来的硬编码中文「图片N」——
 * 其余档案一个字都不变（不改成 i18n，那是通用行为变更，超出本次 6home 接入的范围）。
 */
type MentionDisplayProps = {
  url: string
  index: number
  kind: 'image' | 'video' | 'audio'
  /** 档案措辞前缀（6home：图 / 音频）。缺省 = 沿用通用中文措辞。 */
  label?: string
  nodeView?: boolean
}

export function AssetMentionDisplay(props: MentionDisplayProps): React.JSX.Element {
  const card = parseDramaCardReference(props.url)
  return card ? <CardMentionDisplay {...props} card={card} /> : <MediaMentionDisplay {...props} />
}

type CardReference = NonNullable<ReturnType<typeof parseDramaCardReference>>

// A separately chosen canvas image can still be resolved at submission.
// This status describes only the card referenced by the original ID.
function cardStatus(card: CardReference, projectId: string | null, hasSnapshot: boolean,
  entry?: { imageVersionId?: string }) {
  if (!projectId) return
  if (projectId !== card.projectId) return 'foreignCard'
  if (!hasSnapshot) return
  if (card.assetId.includes(':image:') || entry?.imageVersionId === card.assetId) return 'missingVersion'
  return entry ? 'card' : 'unlinked'
}

const statusLabels = {
  unlinked: 'assetLibrary.cardUnlinked',
  foreignCard: 'assetLibrary.cardUnlinked',
  missingVersion: 'assetLibrary.cardVersionUnavailable',
  card: 'assetLibrary.cardWithoutImage',
} as const

function CardMentionDisplay({ card, ...props }: MentionDisplayProps & { card: CardReference }) {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const directory = useDramaVideoReferences(projectId === card.projectId ? projectId : null)
  const image = findVideoCardImage(projectId || '', props.url, directory.cards)
  const entry = directory.cards.find(row => row.id === card.assetId || row.imageVersionId === card.assetId)
  const currentName = entry?.name
  const label = '@' + (currentName || card.name).replace(/^@/, '')
  if (image) return <MediaMentionDisplay {...props} url={image.url} cardLabel={label} />
  const state = cardStatus(card, projectId, directory.hasSnapshot, entry)
  const warning = !!state && state !== 'card'
  const status = state && t(statusLabels[state])
  const hint = !state ? undefined : state === 'unlinked' ? t('assetLibrary.cardUnlinkedHint')
    : t(`generationCommon.composer.magicReferenceIssue.${state}`)
  const names = currentName && currentName !== card.name
    ? t('assetLibrary.cardRenamed', { name: currentName, original: card.name }) : label
  const Wrapper = props.nodeView ? NodeViewWrapper : 'span'
  return <Wrapper {...(props.nodeView ? { as: 'span' } : {})}
    data-asset-mention="" data-drama-card-reference={card.assetId} data-card-state={state}
    className={mentionClass(warning, false)} role="group" aria-label={label} aria-description={hint}
    title={hint ? names + ' · ' + hint : names} contentEditable={false}>
    <span className="truncate text-[0.78em] font-medium leading-tight text-oxlyc-ink">{label}</span>
    {/* Keep status out of the prompt, copied text and asset matching. */}
    {status && <span aria-hidden="true" data-card-status={status}
      className={cn('shrink-0 border-l pl-[0.45em] text-[0.78em] leading-tight after:content-[attr(data-card-status)]',
        warning ? 'border-oxlyc-warning/50 text-[color:color-mix(in_srgb,var(--oxlyc-warning)_64%,var(--oxlyc-ink))]'
          : 'border-oxlyc-line text-oxlyc-ink-70')} />}
  </Wrapper>
}

function MediaMentionDisplay({ url, index, kind, label, cardLabel, nodeView = false }: MentionDisplayProps & { cardLabel?: string }): React.JSX.Element {
  const { t } = useTranslation()
  const disconnected = React.useContext(DisconnectedMentions).includes(url) && !cardLabel
  const Wrapper = nodeView ? NodeViewWrapper : 'span'
  const name = kind === 'audio' ? '音频' : kind === 'video' ? '视频' : '图片'
  const indexed = Number.isInteger(index) && index > 0
  const labelText = disconnected ? t('assetLibrary.disconnectedMention') : cardLabel ?? (indexed
    ? (label ? `${label}${index}` : `${name}${index}`)
    : `参考${name}`)
  const [viewer,setViewer] = React.useState<HTMLElement | null>(null)
  const imageName = readableMentionImageName(url)
  const preview = useAssetHoverPreview({ renderUrl: url, kind, name: labelText }, 'mention')
  const openImage = (event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    preview.onMouseLeave()
    setViewer(event.currentTarget)
  }
  return (
    <>
      <Wrapper
        {...(nodeView ? { as: 'span' } : {})}
        data-asset-mention=""
        data-disconnected={disconnected || undefined}
        aria-label={kind === 'image' ? labelText+' · '+imageName : labelText}
        title={disconnected ? t('assetLibrary.disconnectedMentionHint') : kind === 'image' ? imageName : undefined}
        role={kind === 'image' ? 'button' : undefined}
        tabIndex={kind === 'image' ? 0 : undefined}
        className={mentionClass(disconnected, true)}
        contentEditable={false}
        onMouseEnter={preview.onMouseEnter}
        onMouseLeave={preview.onMouseLeave}
        onMouseDown={kind === 'image' ? event => {event.preventDefault();event.stopPropagation()} : undefined}
        onClick={kind === 'image' ? openImage : undefined}
        onKeyDown={kind === 'image' ? event => {if(event.key === 'Enter' || event.key === ' ') openImage(event)} : undefined}
      >
        {kind === 'image' ? (
          <AssetThumbnail url={url} className={cn('size-[1.7em] object-cover select-none shrink-0')} />
        ) : (
          <span className={cn('inline-grid size-[1.7em] place-items-center bg-oxlyc-ink-05 shrink-0')} aria-hidden>
            {kind === 'audio' ? <IconMusic className="size-[1em]" /> : <IconVideo className="size-[1em]" />}
          </span>
        )}
        <span className={cn('text-[0.78em] font-medium leading-none whitespace-nowrap', disconnected ? 'text-oxlyc-ink' : 'text-oxlyc-ink-70')}>{labelText}</span>
      </Wrapper>
      {preview.overlay}
      {viewer && kind === 'image' && <ImagePreviewDialog url={url} title={imageName} ariaLabel={'预览'+imageName}
        onOpenStateElement={viewer} nativeModal={!!viewer.closest('dialog[open]')} onClose={()=>setViewer(null)} />}
    </>
  )
}

function readableMentionImageName(url: string): string {
  try {
    const file = decodeURIComponent(new URL(url).pathname.split('/').pop() || '').replace(/\.(?:png|webp|jpe?g|gif|avif)$/i,'')
    return file && !/^[a-f\d-]{32,}$/i.test(file) ? file : '参考图片'
  } catch { return '参考图片' }
}
