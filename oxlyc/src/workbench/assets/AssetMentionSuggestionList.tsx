import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AssetChoiceThumbnail } from './AssetHoverPreview'
import { AssetPreviewButton } from './AssetPreviewButton'
import { cn } from '../../utils/cn'
import type { PromptMentionKind } from './promptMentions'
import type { AssetSemanticTag } from './assetTypes'

export type MentionSuggestionItem = {
  key: string
  url: string
  label: string
  group: 'current' | 'canvas' | 'library'
  assetKind: PromptMentionKind
  semanticTag?: AssetSemanticTag
  thumbUrl?: string
  index?: number
  /** 档案措辞（6home：图 / 音频）——插出来的 chip 用它显示成 @图N 那套写法。 */
  referenceLabel?: string
}
export type MentionSuggestionListRef = { onKeyDown: (args: { event: KeyboardEvent }) => boolean }
type Props = { items: MentionSuggestionItem[]; command: (item: MentionSuggestionItem) => void }
type Section = MentionSuggestionItem['group'] | AssetSemanticTag
const SECTIONS: Section[] = ['current', 'canvas', 'character', 'scene', 'prop', 'library']
const MEDIA: PromptMentionKind[] = ['image', 'video', 'audio']
const LABELS: Record<Section, string> = {
  current: 'assetLibrary.mentionGroupCurrent', canvas: 'assetLibrary.mentionGroupCanvas',
  library: 'assetLibrary.mentionGroupLibrary', character: 'assetLibrary.picker.tabs.character',
  scene: 'assetLibrary.picker.tabs.scene', prop: 'assetLibrary.picker.tabs.prop',
}
const sectionOf = (item: MentionSuggestionItem): Section => item.group === 'current' ? 'current' : item.semanticTag || item.group

type Row = { section: Section; header: true; count: number } | { section: Section; header: false; items: MentionSuggestionItem[] }

const AssetMentionSuggestionList = React.forwardRef<MentionSuggestionListRef, Props>(({ items, command }, ref) => {
  const { t } = useTranslation()
  const [activeKind, setActiveKind] = React.useState<PromptMentionKind>('image')
  const [collapsed, setCollapsed] = React.useState<Partial<Record<Section, boolean>>>({})
  const [selected, setSelected] = React.useState(0)
  const [scroller, setScroller] = React.useState<HTMLDivElement | null>(null)
  const forKind = React.useMemo(() => items.filter(item => item.assetKind === activeKind), [activeKind, items])
  const rows = React.useMemo<Row[]>(() => SECTIONS.flatMap(section => {
    const entries = forKind.filter(item => sectionOf(item) === section)
    if (!entries.length) return []
    const result: Row[] = [{ section, header: true, count: entries.length }]
    if (!collapsed[section]) for (let index = 0; index < entries.length; index += 3) {
      result.push({ section, header: false, items: entries.slice(index, index + 3) })
    }
    return result
  }), [collapsed, forKind])
  const visibleItems = React.useMemo(() => rows.flatMap(row => row.header ? [] : row.items), [rows])
  const virtualizer = useVirtualizer({
    count: rows.length, getScrollElement: () => scroller,
    estimateSize: index => rows[index].header ? 30 : 100,
    overscan: 3,
  })
  React.useLayoutEffect(() => {
    virtualizer.measure()
    setSelected(0)
  }, [rows, virtualizer])
  const pickKind = React.useCallback((kind: PromptMentionKind) => { setActiveKind(kind); setSelected(0); scroller?.scrollTo(0, 0) }, [scroller])
  React.useImperativeHandle(ref, () => ({ onKeyDown: ({ event }) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const direction = event.key === 'ArrowRight' ? 1 : -1
      pickKind(MEDIA[(MEDIA.indexOf(activeKind) + direction + MEDIA.length) % MEDIA.length])
      return true
    }
    if (!visibleItems.length) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + visibleItems.length) % visibleItems.length
      setSelected(next)
      const rowIndex = rows.findIndex(row => !row.header && row.items.includes(visibleItems[next]))
      virtualizer.scrollToIndex(rowIndex, { align: 'auto' })
      return true
    }
    if (event.key === 'Enter') { const item = visibleItems[selected]; if (item) command(item); return true }
    return false
  } }), [activeKind, visibleItems, selected, rows, virtualizer, command, pickKind])
  return <div data-mention-list="true" className="flex flex-col overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-md" style={{ width: 'min(420px, calc(100vw - 16px))' }}>
    <div className="grid grid-cols-3 gap-1 border-b border-oxlyc-line p-1" role="tablist" aria-label={t('assetLibrary.kinds')}>
      {MEDIA.map(kind => <button key={kind} type="button" role="tab" aria-selected={activeKind === kind} data-mention-kind={kind}
        onMouseDown={event => event.preventDefault()} onClick={() => pickKind(kind)}
        className={cn('flex h-8 items-center justify-center gap-2 rounded-oxlyc-sm text-caption', activeKind === kind ? 'bg-oxlyc-accent-soft font-medium text-oxlyc-accent' : 'text-oxlyc-ink-60 hover:bg-oxlyc-ink-05')}>
        {t('assetLibrary.' + kind)}<span className="text-micro opacity-60">{items.filter(item => item.assetKind === kind).length}</span>
      </button>)}
    </div>
    <div ref={setScroller} data-mention-scroll="true" className="overflow-y-auto overscroll-contain p-2" style={{ height: 'min(' + Math.max(48, virtualizer.getTotalSize() + 16) + 'px, 380px, calc(64vh - 40px))' }}>
      {rows.length ? <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>{virtualizer.getVirtualItems().map(virtualRow => {
        const row = rows[virtualRow.index]
        return <div key={virtualRow.key} style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: virtualRow.size, transform: 'translateY(' + virtualRow.start + 'px)' }}>
          {row.header ? <button type="button" data-mention-section={row.section} aria-expanded={!collapsed[row.section]}
            onMouseDown={event => event.preventDefault()} onClick={() => setCollapsed(value => ({ ...value, [row.section]: !value[row.section] }))}
            className="flex h-7 w-full items-center gap-1 rounded-oxlyc-sm px-1 text-left text-micro font-medium text-oxlyc-ink-60 hover:bg-oxlyc-ink-05">
            {collapsed[row.section] ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}{t(LABELS[row.section])}
            <span className="ml-auto text-oxlyc-ink-40">{row.count}</span>
          </button> : <div className="grid grid-cols-3 gap-1.5">{row.items.map(item => {
            const index = visibleItems.indexOf(item)
            const media = { name: item.label, renderUrl: item.url, kind: item.assetKind, thumbUrl: item.thumbUrl }
            return <AssetPreviewButton key={item.key} media={media} data-mention-item={item.key} data-mention-group={item.group} aria-label={item.label} title={item.label}
              aria-current={index === selected ? 'true' : undefined} onMouseDown={event => event.preventDefault()}
              onMouseEnter={() => setSelected(index)} onClick={() => command(item)}
              className={cn('flex min-w-0 flex-col items-start gap-1 rounded-oxlyc-sm p-1.5 text-left', index === selected ? 'bg-oxlyc-accent-soft' : 'hover:bg-oxlyc-ink-05')}>
              <span className="relative block h-14 w-full overflow-hidden rounded-oxlyc-sm bg-oxlyc-ink-05">
                <AssetChoiceThumbnail media={media} alt={item.label} iconSize={22} className="h-full w-full object-contain" />
                {item.group === 'current' ? <span className="absolute bottom-0 right-0 rounded-oxlyc-sm bg-oxlyc-paper px-1 text-micro text-oxlyc-accent">{(item.index ?? 0) + 1}</span> : null}
              </span>
              <span className="line-clamp-2 w-full text-micro leading-[13px] text-oxlyc-ink-80">{item.label}</span>
            </AssetPreviewButton>
          })}</div>}
        </div>
      })}</div> : <div className="grid min-h-12 place-items-center text-micro text-oxlyc-ink-40">{t('assetLibrary.mentionEmpty')}</div>}
    </div>
  </div>
})
AssetMentionSuggestionList.displayName = 'AssetMentionSuggestionList'
export default AssetMentionSuggestionList
