import React from 'react'
import { PromptCoverVideo } from './PromptCoverVideo'
import { useTranslation } from 'react-i18next'
import { PromptCardMenu } from './PromptCardMenu'
import { PromptTypeBadge } from './PromptTypeBadge'
import { cn } from '../../utils/cn'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design'
import type { LibraryPrompt } from '../api/promptLibraryApi'

type Props = {
  prompt: LibraryPrompt
  onSelect: (prompt: LibraryPrompt, rect: DOMRect) => void
  onSendToCanvas: (prompt: LibraryPrompt) => void
  onEdit: (prompt: LibraryPrompt) => void
  onDelete: (prompt: LibraryPrompt) => void
}

// 我的库卡片:有封面时图片铺满、标题压在底部；无封面继续显示提示词摘要。点开走同一预览浮层。
export const UserPromptCard = React.memo(function UserPromptCard({
  prompt,
  onSelect,
  onEdit,
  onSendToCanvas,
  onDelete,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null)
  const closeMenu = React.useCallback(() => setMenu(null), [])
  const clickTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelPreview = () => { if (clickTimer.current !== null) clearTimeout(clickTimer.current); clickTimer.current = null }
  React.useEffect(() => () => { if (clickTimer.current !== null) clearTimeout(clickTimer.current) }, [])
  const [coverBroken, setCoverBroken] = React.useState(false)
  const [hovered, setHovered] = React.useState(false)
  React.useEffect(() => setCoverBroken(false), [prompt.mediaUrl])
  const hasCover = Boolean(prompt.mediaUrl) && !coverBroken
  const isUntitled =
    prompt.title === '未命名提示词' ||
    prompt.title === 'Untitled prompt' ||
    prompt.title === t('libraries.prompt.card.unnamed')

  return (
    <>
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            'studio-card prompt-library-card group relative flex flex-col w-full aspect-[4/3] overflow-hidden text-left cursor-pointer select-none',
            'p-2.5',
            'transition-[transform,box-shadow] duration-[var(--oxlyc-transition-fast)] hover:-translate-y-0.5 hover:shadow-oxlyc-md',
          )}
          role="button"
          data-has-cover={hasCover}
          tabIndex={0}
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onClick={(event) => {
            event.stopPropagation()
            cancelPreview()
            if (event.detail > 1) return
            const rect = event.currentTarget.getBoundingClientRect()
            clickTimer.current = setTimeout(() => { clickTimer.current = null; setHovered(false); onSelect(prompt, rect) }, 500)
          }}
          onDoubleClick={(event) => {
            event.preventDefault(); event.stopPropagation(); cancelPreview(); setHovered(false); onSendToCanvas(prompt)
          }}
          onContextMenu={(event) => {
            event.preventDefault(); event.stopPropagation(); cancelPreview(); setHovered(false)
            setMenu({ x: event.clientX, y: event.clientY })
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelect(prompt, event.currentTarget.getBoundingClientRect())
            }
          }}
        >
          {hasCover && prompt.mediaType === 'video' ? (
            <PromptCoverVideo src={prompt.mediaUrl} playing={hovered} className="pointer-events-none absolute inset-0 size-full object-cover" onError={() => setCoverBroken(true)} />
          ) : hasCover ? (
            <img
              src={prompt.mediaUrl}
              alt={prompt.title}
              loading="lazy"
              draggable={false}
              className="absolute inset-0 size-full object-cover"
              onError={() => setCoverBroken(true)}
            />
          ) : null}
          {hasCover ? <span className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-oxlyc-media-veil to-transparent" aria-hidden="true" /> : null}

          <div className="relative z-[1] mb-1.5 w-fit">
            <PromptTypeBadge type={prompt.promptType} />
          </div>

          <p className={cn('relative z-[1] flex-1 min-h-0 overflow-hidden text-caption leading-relaxed', hasCover ? 'opacity-0' : 'text-oxlyc-ink-80')}>
            {prompt.prompt}
          </p>

          {prompt.title && !isUntitled ? (
            <span className={cn('prompt-library-card__title relative z-[1] block mt-1.5 truncate', hasCover ? 'rounded bg-black/80 px-2 py-1.5 text-body-sm font-semibold text-white' : 'text-body-sm font-semibold text-oxlyc-ink')}>{prompt.title}</span>
          ) : null}

        </div>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-56 whitespace-normal leading-snug">
        {prompt.title}
      </TooltipContent>
    </Tooltip>
    {menu ? <PromptCardMenu {...menu} onClose={closeMenu} onEdit={() => onEdit(prompt)} onDelete={() => onDelete(prompt)} /> : null}
    </>
  )
})
