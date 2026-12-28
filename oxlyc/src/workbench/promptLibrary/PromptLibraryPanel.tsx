import { uiText } from '../../../electron/i18n/uiText'
/**
 * 提示词库面板。借鉴 infinite-canvas 的提示词库,但瘦身:库只管「靠封面挑起点 → 送上画布」,
 * AI 优化下沉到节点 composer(不在库内重复)。居中大画廊 + 遮罩;点卡片 FLIP 放大浮到中央预览。
 * 当前只展示「我的库」(用户级·跨项目,手写可改可删)；精选入口暂时隐藏。
 */
import React from 'react'
import { useWorkbenchStore } from '../workbenchStore'
import { toast } from '../../ui/toast'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import './promptLibraryStyle.css'
import { cn } from '../../utils/cn'
import { confirmDialog, OxlycWordmark, DesignEmptyState, DesignSearchInput, TooltipProvider } from '../../design'
import { showUndoToast } from '../../utils/showUndoToast'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { filterPrompts, type LibraryPrompt, type PromptCategory } from '../api/promptLibraryApi'
import { useUserPrompts } from './useUserPrompts'
import { UserPromptCard } from './UserPromptCard'
import { UserPromptComposer } from './UserPromptComposer'
import { PromptPreviewOverlay } from './PromptPreviewOverlay'
import { PromptSyncButton } from './PromptSyncButton'
import { recordAllClick } from './promptSyncUnlock'

const GRID_GAP = 12 // gap-3
const MIN_CARD_WIDTH = 200 // 卡片最小宽,据此推列数(窄窗自动减列,不再写死 4 列挤压)
const COMPACT_CARD_WIDTH = 180

const CATEGORY_OPTIONS: { value: PromptCategory; labelKey: 'libraries.prompt.category.all' | 'libraries.prompt.category.image' | 'libraries.prompt.category.video' }[] = [
  { value: 'all', labelKey: 'libraries.prompt.category.all' },
  { value: 'image', labelKey: 'libraries.prompt.category.image' },
  { value: 'video', labelKey: 'libraries.prompt.category.video' },
]

type PromptLibraryContentProps = {
  active: boolean
  projectId?: string | null
  compact?: boolean
  showHeader?: boolean
  onClose?: () => void
  className?: string
}

type Selected = { prompt: LibraryPrompt; rect: DOMRect }

export function PromptLibraryContent({
  active,
  projectId = null,
  compact = false,
  showHeader = true,
  onClose,
  className,
}: PromptLibraryContentProps): React.JSX.Element {
  const { t } = useTranslation()
  const [category, setCategory] = React.useState<PromptCategory>('all')
  const categoryId = React.useId()
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState<Selected | null>(null)
  const [scrollEl, setScrollEl] = React.useState<HTMLDivElement | null>(null)
  const [composing, setComposing] = React.useState(false)
  const [editing, setEditing] = React.useState<LibraryPrompt | null>(null)
  const [syncUnlocked, setSyncUnlocked] = React.useState(false)
  const allClicks = React.useRef<number[]>([])
  React.useEffect(() => { if (!active) { setSyncUnlocked(false); allClicks.current = [] } }, [active])

  const user = useUserPrompts(active)
  const visible = React.useMemo(() => filterPrompts(user.items, category, query), [user.items, category, query])

  // 响应式列数，窄窗自动减列，避免卡片被挤压。
  const [contentWidth, setContentWidth] = React.useState(0)
  React.useEffect(() => {
    if (!scrollEl) return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w) setContentWidth(w)
    })
    ro.observe(scrollEl)
    return () => ro.disconnect()
  }, [scrollEl])

  const width = contentWidth || (compact ? 416 : 920) // 测量前的合理回退（库侧栏 / 960 面板）
  const minCardWidth = compact ? COMPACT_CARD_WIDTH : MIN_CARD_WIDTH
  const minCols = compact ? 1 : 2
  // A dock can be widened to the full work area. Keep a readable cover size there too.
  const maxCols = 6
  const cols = Math.max(minCols, Math.min(maxCols, Math.floor((width + GRID_GAP) / (minCardWidth + GRID_GAP))))
  React.useEffect(() => {
    if (!active || !onClose) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !selected) onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [active, onClose, selected])

  const handleSelect = React.useCallback((prompt: LibraryPrompt, rect: DOMRect) => {
    setSelected({ prompt, rect })
  }, [])

  // 送上画布:按提示词类型建图/视频节点(都落分镜),prompt 直接灌入;撤销 toast 可删。
  const handleSendToCanvas = React.useCallback((prompt: LibraryPrompt) => {
    const store = useGenerationCanvasStore.getState()
    const node = store.addNode({
      kind: prompt.promptType === 'video' ? 'video' : 'image',
      prompt: prompt.prompt,
      title: prompt.title,
      categoryId: useWorkbenchStore.getState().activeCategoryId,
      select: true,
    })
    setSelected(null)
    onClose?.()
    useWorkbenchStore.getState().setWorkspaceMode('generation')
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: node.id } }))
    })
    showUndoToast({
      message: t('libraries.prompt.sentToCanvas', { kind: prompt.promptType === 'video' ? t('libraries.prompt.category.video') : t('libraries.prompt.storyboard') }),
      onUndo: () => useGenerationCanvasStore.getState().deleteNode(node.id),
    })
  }, [t, onClose])

  const handleNew = React.useCallback(() => { setEditing(null); setComposing(true) }, [])
  const handleEdit = React.useCallback((prompt: LibraryPrompt) => { setComposing(false); setEditing(prompt) }, [])
  const handleDelete = React.useCallback(async (prompt: LibraryPrompt) => {
    const confirmed = await confirmDialog({ title: uiText('deletePrompt'), message: uiText('deleteNodesAlreadyAddedToTheCanvasWill', { value1: prompt.title }), confirmLabel: t('libraries.prompt.card.delete'), danger: true })
    if (!confirmed) return
    try { await user.remove(prompt.id) } catch (error) { toast(error instanceof Error ? error.message : uiText('deleteFailed'), 'error'); return }
    showUndoToast({
      message: t('libraries.prompt.removedFromMine', { title: prompt.title }),
      onUndo: () => void user.add({
        title: prompt.title,
        prompt: prompt.prompt,
        promptType: prompt.promptType,
        referenceImages: prompt.referenceImages,
        cover: prompt.mediaUrl ? { url: prompt.mediaUrl, type: prompt.mediaType } : null,
      }),
    })
  }, [user, t])

  const showComposer = composing || editing !== null
  const showNewTile = !showComposer

  const categoryTabs = (
    <div
      className={cn('prompt-library-tabs inline-flex p-0.5', compact ? 'w-full' : 'shrink-0')}
      role="tablist"
      aria-label={t('libraries.prompt.categoryAria')}
    >
      {CATEGORY_OPTIONS.map((option, index) => {
        const activeOption = category === option.value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            id={`${categoryId}-${option.value}`}
            aria-controls={`${categoryId}-results`}
            aria-selected={activeOption}
            tabIndex={activeOption ? 0 : -1}
            onKeyDown={event => {
              const count = CATEGORY_OPTIONS.length
              const target = {
                ArrowLeft: (index + count - 1) % count,
                ArrowRight: (index + 1) % count,
                Home: 0,
                End: count - 1,
              }[event.key]
              if (target === undefined) return
              event.preventDefault()
              event.stopPropagation()
              setCategory(CATEGORY_OPTIONS[target].value)
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
            }}
            className={cn(
              'text-caption cursor-pointer border-0 bg-transparent whitespace-nowrap',
              'transition-[background,color] duration-[var(--oxlyc-transition-fast)]',
              compact ? 'min-w-0 flex-1 px-2 py-1' : 'px-3 py-1',
              activeOption
                ? 'bg-oxlyc-paper text-oxlyc-ink font-semibold shadow-oxlyc-sm'
                : 'text-oxlyc-ink-60 hover:text-oxlyc-ink',
            )}
            onClick={() => {
              setCategory(option.value)
              if (option.value === 'all' && !syncUnlocked) {
                allClicks.current = recordAllClick(allClicks.current, Date.now())
                if (allClicks.current.length >= 6) { allClicks.current = []; setSyncUnlocked(true) }
              } else if (option.value !== 'all') allClicks.current = []
            }}
          >
            {t(option.labelKey)}
          </button>
        )
      })}
    </div>
  )

  return (
    <TooltipProvider delayDuration={180} skipDelayDuration={80}>
      <>
        <div className={cn('prompt-library-surface flex min-h-0 flex-1 flex-col overflow-hidden', className)}>
          {/* 头部 */}
          {showHeader ? (
            <div className={cn('studio-panel-header flex items-center gap-2')}>
              <DotMatrixIcon name="prompts" size={20} className="prompt-library-accent" />
              <b className={cn('text-body-sm font-semibold text-oxlyc-ink')}>{t('libraries.prompt.title')}</b>
              <OxlycWordmark fontSize={13} className={cn('text-oxlyc-ink-40')} />
              <span className={cn('text-caption text-oxlyc-ink-40')}>· {user.items.length}</span>
              <span className={cn('flex-1')} />
              {onClose ? (
                <button
                  type="button"
                  className={cn('w-7 h-7 grid place-items-center rounded-oxlyc-sm cursor-pointer border-0 bg-transparent', 'text-oxlyc-ink-40 hover:text-oxlyc-ink hover:bg-oxlyc-ink-05')}
                  aria-label={t('libraries.prompt.closeAria')}
                  onClick={onClose}
                >
                  <DotMatrixIcon name="close" size={16} />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* 工具行 */}
          <div className={cn('prompt-library-toolbar flex gap-2', compact ? 'flex-col px-3 py-3' : 'items-center px-5 py-2.5')}>
            {categoryTabs}
            <DesignSearchInput
              size="md"
              className={cn('prompt-library-search', compact ? 'w-full' : 'flex-1')}
              placeholder={t('libraries.prompt.searchPlaceholder')}
              ariaLabel={t('libraries.prompt.searchAria')}
              value={query}
              onChange={setQuery}
            />
            {syncUnlocked ? <PromptSyncButton onSync={user.sync} disabled={showComposer || user.loading} /> : null}
          </div>

          {/* 网格 / 状态 */}
          <div
            ref={setScrollEl}
            role="tabpanel"
            id={`${categoryId}-results`}
            aria-labelledby={`${categoryId}-${category}`}
            className={cn('studio-grid prompt-library-grid flex-1 overflow-y-auto select-none', compact ? 'px-3 pb-3' : 'px-5 pb-5')}
          >
            {showComposer ? (
              <UserPromptComposer
                key={editing?.id ?? 'new'}
                initial={editing}
                projectId={projectId}
                onSubmit={async (draft) => {
                  if (editing) await user.update(editing.id, draft)
                  else await user.add(draft)
                  setComposing(false)
                  setEditing(null)
                }}
                onCancel={() => { setComposing(false); setEditing(null) }}
              />
            ) : null}

            <div className={cn('grid gap-3')} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {showNewTile ? (
                <button
                  type="button"
                  onClick={handleNew}
                  className={cn('prompt-library-new flex flex-col items-center justify-center gap-1.5 w-full aspect-[4/3] cursor-pointer', 'rounded-oxlyc border border-dashed border-oxlyc-line text-oxlyc-ink-60', 'transition-colors')}
                >
                  <DotMatrixIcon name="plus" size={28} />
                  <span className={cn('text-caption')}>{t('libraries.prompt.create')}</span>
                </button>
              ) : null}
              {visible.map((prompt) => (
                <UserPromptCard key={prompt.id} prompt={prompt} onSelect={handleSelect} onSendToCanvas={handleSendToCanvas} onEdit={handleEdit} onDelete={handleDelete} />
              ))}
              {!visible.length && !user.loading && (query || category !== 'all') ? (
                <div className={cn('col-span-full py-10')}>
                  <DesignEmptyState title={t('libraries.prompt.noMatch')} description={t('libraries.prompt.tryAnotherFilter')} />
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {selected ? (
          <PromptPreviewOverlay
            prompt={selected.prompt}
            originRect={selected.rect}
            onClose={() => setSelected(null)}
            onSendToCanvas={handleSendToCanvas}
          />
        ) : null}
      </>
    </TooltipProvider>
  )
}

// 注：这里原本还有一个 PromptLibraryPanel（960px 全屏 modal 壳）。它只监听 oxlyc-open-prompt-library，
// 全仓零 dispatch —— 永远打不开，用户从没见过（活的是侧栏用的 Content 版）。
// 2026-08-02 §1.5 清死码时删除，并焊了 src/customEventWiring.test.ts 防同类复发。
