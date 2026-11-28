import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { cn } from '../../utils/cn'
import { IconMusic, IconVideo } from '../../vendor/tablerIcons'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import { useAssetHoverPreview } from './AssetHoverPreview'

export function playAssetMentionHoverAudio(audio: Pick<HTMLAudioElement, 'currentTime' | 'pause' | 'play'>): void {
  audio.pause()
  try {
    audio.currentTime = 0
  } catch {
    // 尚未加载到可定位状态时直接尝试播放，不能让试听失败影响编辑器。
  }
  void audio.play().catch(() => {
    // 音频失效或系统暂时禁止自动播放时静默失败，提示词编辑仍可继续。
  })
}

export function stopAssetMentionHoverAudio(audio: Pick<HTMLAudioElement, 'currentTime' | 'pause'>): void {
  audio.pause()
  try {
    audio.currentTime = 0
  } catch {
    // 同上：媒体尚未就绪时只暂停即可。
  }
}

// @ 内联引用 chip 的 nodeview 组件:句中一个 18px 缩略图(样张 v4 .atChip)。
// 单独成文件,让 AssetMentionNode 只导出 Tiptap Node(非组件)——避免 react-refresh/only-export-components 警告。
export default function AssetMentionChip({ node }: NodeViewProps): JSX.Element {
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
export function AssetMentionDisplay({ url, index, kind, label, nodeView = false }: {
  url: string
  index: number
  kind: 'image' | 'video' | 'audio'
  /** 档案措辞前缀（6home：图 / 音频）。缺省 = 沿用通用中文措辞。 */
  label?: string
  nodeView?: boolean
}): JSX.Element {
  const Wrapper = nodeView ? NodeViewWrapper : 'span'
  const name = kind === 'audio' ? '音频' : kind === 'video' ? '视频' : '图片'
  const indexed = Number.isInteger(index) && index > 0
  const labelText = indexed
    ? (label ? `${label}${index}` : `${name}${index}`)
    : `参考${name}`
  const preview = useAssetHoverPreview({ renderUrl: url, kind, name: labelText }, 'mention')
  return (
    <>
      <Wrapper
        {...(nodeView ? { as: 'span' } : {})}
        data-asset-mention=""
        aria-label={labelText}
        className={cn('inline-flex align-[-0.38em] h-[1.7em] items-center gap-[0.3em] mx-[0.15em] pr-[0.45em] rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 overflow-hidden cursor-pointer hover:outline hover:outline-2 hover:outline-offset-1 hover:outline-oxlyc-accent')}
        contentEditable={false}
        onMouseEnter={preview.onMouseEnter}
        onMouseLeave={preview.onMouseLeave}
      >
        {kind === 'image' ? (
          <AssetThumbnail url={url} className={cn('size-[1.7em] object-cover select-none shrink-0')} />
        ) : (
          <span className={cn('inline-grid size-[1.7em] place-items-center bg-oxlyc-ink-05 shrink-0')} aria-hidden>
            {kind === 'audio' ? <IconMusic className="size-[1em]" /> : <IconVideo className="size-[1em]" />}
          </span>
        )}
        <span className={cn('text-[0.78em] font-medium leading-none text-oxlyc-ink-70 whitespace-nowrap')}>{labelText}</span>
      </Wrapper>
      {preview.overlay}
    </>
  )
}
