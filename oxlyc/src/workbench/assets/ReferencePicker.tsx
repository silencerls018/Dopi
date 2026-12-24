import React from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  IconAdjustmentsHorizontal, IconChevronDown, IconClock, IconLayoutGrid, IconLayoutList,
  IconMusic, IconPhoto, IconSearch, IconSortDescending2, IconUpload, IconVideo, IconX,
} from '@tabler/icons-react'
import { showInfoToast } from '../../utils/showInfoToast'
import { dropKindFromFile } from '../generationCanvas/model/nodeAssetDrop'
import { assetBrowserChildTabs, type AssetBrowserTab } from './assetBrowserModel'
import type { AssetKind } from './assetTypes'
import { initialMediaKind, mediaKinds, pickerScopes, referenceFamilies, type PickerScope, type PickerSort, type ReferenceChoice } from './referencePickerModel'
import { PickerDetail, PickerItem } from './ReferencePickerItems'
import './assetPicker.css'

export type PickerKeyHandler = { onKeyDown: (args: { event: KeyboardEvent }) => boolean }
type Props = {
  mention?: boolean
  query?: string
  loading?: boolean
  search: (q: string) => ReferenceChoice[]
  onChoose: (item: ReferenceChoice) => void
  onUpload?: (file: File, kind: AssetKind) => void
  onBrowse?: () => void
  uploading?: boolean
  accept?: AssetKind[]
  atLimitKinds?: AssetKind[]
  className?: string
}
const icons = { image: IconPhoto, video: IconVideo, audio: IconMusic }
const sourceLabels = {
  quick: 'assetLibrary.picker.quick.suggested',
  all: 'assetLibrary.picker.quick.all', canvas: 'assetLibrary.mentionGroupCanvas',
  project: 'assetLibrary.mentionGroupLibrary', current: 'assetLibrary.picker.quick.current',
}
const sortOptions: PickerSort[] = ['newest', 'oldest', 'name']
const layoutKey = 'dopi.referencePicker.view'
function savedLayout() {
  try { return localStorage.getItem(layoutKey) === 'compare' } catch { return false }
}

export const ReferencePicker = React.forwardRef<PickerKeyHandler, Props>(function ReferencePicker({
  mention = false, query = '', loading, search, onChoose, onUpload, onBrowse, uploading,
  accept, atLimitKinds, className,
}, ref) {
  const { t } = useTranslation()
  const [edited, setEdited] = React.useState<string | null>(null)
  const text = edited ?? query
  const [requestedKind, setKind] = React.useState<AssetKind>()
  const [requestedScope, setScope] = React.useState<PickerScope>('quick')
  const scope = text.trim() && requestedScope === 'quick' ? 'all' : requestedScope
  const [tag, setTag] = React.useState<AssetBrowserTab>('all')
  const [sort, setSort] = React.useState<PickerSort>('newest')
  const [compare, setCompare] = React.useState(savedLayout)
  const [selection, setSelection] = React.useState<{ family: string; version?: ReferenceChoice }>()
  const [scroller, setScroller] = React.useState<HTMLDivElement | null>(null)
  const [width, setWidth] = React.useState(470)
  const file = React.useRef<HTMLInputElement>(null)
  const input = React.useRef<HTMLInputElement>(null)
  const header = React.useRef<HTMLDivElement>(null)
  const items = React.useMemo(() => search(text), [search, text])
  const kinds = React.useMemo(() => mediaKinds.filter(k => !accept?.length || accept.includes(k)), [accept])
  const initialKind = React.useMemo(() => initialMediaKind(items, kinds, mention, scope), [items, kinds, mention, scope])
  const pinned = compare ? selection?.version : undefined
  const preferred = requestedKind ?? pinned?.assetKind
  const kind = preferred && kinds.includes(preferred) ? preferred : initialKind
  const { rows, counts } = React.useMemo(() => referenceFamilies(items, scope, sort, kind, tag, mention),
    [items, scope, sort, kind, tag, mention])
  const priority = mention && rows[0]?.cover.group === 'current'
    ? (rows[0].cover.linked ? 'linkedFirst' : 'assignedFirst') : 'canvasFirst'
  const selectedIndex = selection ? Math.max(0, rows.findIndex(x => x.key === selection.family)) : 0
  const row = rows[selectedIndex]
  // A generation may complete while the user is comparing versions. A result can
  // move from primary to history (changing its key) but the chosen file must not change.
  const selected = pinned ? row?.versions.find(x => x.url === pinned.url && x.ownerResultId === pinned.ownerResultId) : row?.cover
  const stale = !!pinned && !selected
  const columns = compare ? 1 : width < 350 ? 3 : 4
  const rowHeight = compare ? 66 : width < 350 ? 118 : 148
  const list = useVirtualizer({
    count: Math.ceil(rows.length / columns), getScrollElement: () => scroller,
    estimateSize: () => rowHeight, overscan: 1,
  })
  const reset = () => { setSelection(undefined); if (scroller) scroller.scrollTop = 0 }
  React.useLayoutEffect(() => {
    const top = header.current
    if (!top) return
    const resize = () => setWidth(top.clientWidth)
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(top)
    return () => observer.disconnect()
  }, [])
  React.useLayoutEffect(() => {
    setEdited(null)
    setKind(undefined)
    setTag('all')
    setSelection(undefined)
  }, [query])
  React.useLayoutEffect(() => {
    list.measure()
    if (scroller) scroller.scrollTop = 0
  }, [text, kind, scope, tag, sort, columns, rowHeight, list, scroller])
  React.useLayoutEffect(() => {
    // A saved comparison preference opens directly on the first preview.
    if (compare && !loading && !selection && row) setSelection({ family: row.key, version: row.cover })
  }, [compare, loading, selection, row])
  React.useLayoutEffect(() => {
    if (stale && scroller) scroller.scrollTop = 0
    else if (compare && scroller) list.scrollToIndex(selectedIndex, { align: 'auto' })
  }, [compare, scroller, selectedIndex, list, stale])
  function choose(item: ReferenceChoice) {
    if (atLimitKinds?.includes(item.assetKind)) { showInfoToast(t('assetLibrary.picker.typeLimitReached')); return }
    onChoose(item)
  }
  function changeKind(next: AssetKind) { reset(); setKind(next); setTag('all') }
  function move(delta: number) {
    if (!rows.length) return
    const index = (selectedIndex + delta + rows.length) % rows.length
    setSelection({ family: rows[index].key, version: compare ? rows[index].cover : undefined })
    list.scrollToIndex(Math.floor(index / columns), { align: 'auto' })
  }
  function key(event: KeyboardEvent) {
    if (event.isComposing) return false
    if (event.key === '/' && event.target !== input.current) { input.current?.focus(); return true }
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && event.target !== input.current) {
      changeKind(kinds[(kinds.indexOf(kind) + (event.key === 'ArrowLeft' ? -1 : 1) + kinds.length) % kinds.length])
      return true
    }
    if (stale && event.key === 'Enter') return true
    if (!rows.length) return false
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      move(event.key === 'ArrowUp' ? -1 : 1)
      return true
    }
    if (event.key === 'Enter' && selected) { choose(selected); return true }
    return false
  }
  React.useImperativeHandle(ref, () => ({ onKeyDown: ({ event }) => key(event) }))
  function upload(candidate?: File) {
    if (!candidate || !onUpload || uploading) return
    const type = dropKindFromFile(candidate)
    if (!type || !kinds.includes(type)) { showInfoToast(t('generationCommon.node.assetDrop.unsupported')); return }
    if (atLimitKinds?.includes(type)) { showInfoToast(t('assetLibrary.picker.typeLimitReached')); return }
    onUpload(candidate, type)
  }
  function edit(value: string) { setEdited(value); setKind(undefined); setTag('all'); reset() }
  function toggle() {
    if (!compare && row) setSelection({ family: row.key, version: row.cover })
    else if (stale) setSelection(undefined)
    setCompare(!compare)
    try { localStorage.setItem(layoutKey, compare ? 'grid' : 'compare') } catch { /* optional UI preference */ }
  }
  const targetLabel = compare ? t('assetLibrary.picker.quick.grid') : t('assetLibrary.picker.quick.compare')
  return <div className={['asset-picker', compare && 'rp-compare', className].filter(Boolean).join(' ')}
    data-testid={mention ? undefined : 'asset-picker'} data-mention-list={mention || undefined}
    data-canvas-wheel-lock="true" data-canvas-pointer-lock="true" data-picker-view={compare ? 'compare' : 'grid'}
    onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
    onWheel={event => event.stopPropagation()}
    onDragOver={event => { event.preventDefault(); event.stopPropagation() }}
    onDrop={event => { event.preventDefault(); event.stopPropagation(); upload(event.dataTransfer.files?.[0]) }}>
    <div className="rp-header" ref={header}>
      <div className="rp-top">
        <label className="rp-search">
          <IconSearch size={16} />
          <input ref={input} value={text} aria-label={t('assetLibrary.picker.searchAria')}
            onChange={event => edit(event.target.value)} placeholder={t('assetLibrary.picker.quick.search')}
            onKeyDown={event => {
              if (event.key !== 'Escape') event.stopPropagation()
              if (key(event.nativeEvent)) event.preventDefault()
            }} />
          {text && <button type="button" aria-label={t('assetLibrary.picker.quick.clear')}
            onClick={() => { edit(''); input.current?.focus() }}><IconX size={14}/></button>}
        </label>
        {onUpload && <>
          <input type="file" ref={file} hidden accept={kinds.map(k => k + '/*').join(',')}
            onChange={event => { upload(event.target.files?.[0]); event.target.value = '' }}/>
          <button type="button" className="rp-import" disabled={uploading} aria-label={t('assetLibrary.picker.uploadLocal')}
            onClick={() => file.current?.click()}><IconUpload size={16}/>
            <span>{t(uploading ? 'assetLibrary.picker.uploadingEllipsis' : 'assetLibrary.picker.quick.import')}</span>
          </button>
        </>}
      </div>
      <div className="rp-controls rp-media-tabs">
        <div role="tablist" aria-label={t('assetLibrary.kinds')}>
          {kinds.map(k => {
            const Icon = icons[k]
            return <button type="button" key={k} role="tab" aria-selected={k === kind} data-mention-kind={k}
              onClick={() => changeKind(k)}><Icon size={16}/>{t('assetLibrary.' + k)}<small>{counts[k]}</small></button>
          })}
        </div>
        {scope === 'quick' || scope === 'current'
          ? <span className="rp-sort-label">{t('assetLibrary.picker.quick.' + (scope === 'quick' ? priority : 'order'))}</span>
          : <label className="rp-select">
            <IconSortDescending2 size={16}/><span>{t('assetLibrary.picker.quick.' + sort)}</span><IconChevronDown size={12}/>
            <select value={sort} aria-label={t('assetLibrary.picker.quick.sort')}
              onChange={event => { reset(); setSort(event.target.value as PickerSort) }}>
              {sortOptions.map(k => <option key={k} value={k}>{t('assetLibrary.picker.quick.' + k)}</option>)}
            </select>
          </label>}
      </div>
      <div className="rp-controls rp-filters">
        <div className="rp-scope">
          {pickerScopes.filter(s => s !== 'quick' || !text.trim()).map(s =>
            <button key={s} type="button" aria-pressed={scope === s} data-picker-scope={s}
              onClick={() => { reset(); setScope(s) }}>{t(sourceLabels[s])}</button>)}
        </div>
        {kind !== 'video' && <label className="rp-select" data-active={tag !== 'all'}>
          <IconAdjustmentsHorizontal size={16} />
          <span>{tag === 'all' ? t('assetLibrary.picker.quick.category') : t('assetLibrary.picker.tabs.' + tag)}</span>
          <IconChevronDown size={12}/>
          <select aria-label={t('assetLibrary.picker.browserTabs')} value={tag}
            onChange={event => { reset(); setTag(event.target.value as AssetBrowserTab) }}>
            <option value="all">{t('assetLibrary.picker.quick.all')}</option>
            {assetBrowserChildTabs(kind).map(k => <option key={k} value={k}>{t('assetLibrary.picker.tabs.' + k)}</option>)}
          </select>
        </label>}
      </div>
    </div>
    <div className="rp-content">
      {compare && selected && <PickerDetail row={row} selected={selected} mention={mention} more={rows.length > 1} onMove={move}
        onVersion={item => setSelection({ family: row.key, version: item })} onChoose={() => choose(selected)} />}
      <div className="rp-scroll" ref={setScroller} data-asset-browser-scroll data-mention-scroll={mention || undefined}>
        {stale && <span className="rp-warning" role="alert">{t('connection.resultUnavailable')}</span>}
        {!rows.length ? <div className="rp-empty" role="status">
          {t(loading ? 'assetLibrary.picker.loading' : text ? 'assetLibrary.picker.noMatches' : 'assetLibrary.picker.emptyCategory')}
        </div> : <div className="rp-space" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map(v => <div className="rp-row" key={v.key} style={{
            transform: 'translateY(' + v.start + 'px)', gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))',
            height: rowHeight,
          }}>
            {rows.slice(v.index * columns, (v.index + 1) * columns).map(entry => <PickerItem
              row={entry} key={entry.key} active={!stale && row === entry} compare={compare} mention={mention}
              limited={!!atLimitKinds?.includes(kind)}
              onActivate={() => { if (compare || row !== entry) setSelection({ family: entry.key, version: compare ? entry.cover : undefined }) }}
              onChoose={() => choose(entry.cover)}
              onVersions={() => { setSelection({ family: entry.key, version: entry.cover }); setCompare(true) }} />)}
          </div>)}
        </div>}
      </div>
    </div>
    <div className="rp-bottom">
      <span className="rp-hint"><IconClock size={14}/>{t('assetLibrary.picker.quick.' +
        (scope === 'quick' ? (mention ? 'mentionHint' : 'addHint')
          : scope === 'current' ? 'order' : sort === 'name' ? 'nameSort' : 'dateSort'))}</span>
      <button type="button" onClick={toggle} data-picker-switch aria-label={targetLabel} title={targetLabel}>
        {compare ? <IconLayoutGrid size={15}/> : <IconLayoutList size={15}/>}{targetLabel}
      </button>
      {onBrowse && <button type="button" onClick={onBrowse} aria-label={t('assetLibrary.picker.browseAllAssets')}>
        <IconLayoutGrid size={15}/>{t('assetLibrary.picker.quick.browse')}
      </button>}
    </div>
  </div>
})
