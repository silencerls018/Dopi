import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronLeft, IconChevronRight, IconPlayerPlayFilled, IconPlus, IconStack2 } from '@tabler/icons-react'
import { AssetChoiceThumbnail, HoverContent } from './AssetHoverPreview'
import { AssetPreviewButton } from './AssetPreviewButton'
import { assetBrowserPreviewProfile } from './assetBrowserPreviewProfile'
import { choiceName, originOf, type ReferenceChoice, type ReferenceFamily } from './referencePickerModel'

function preview(item: ReferenceChoice) {
  return { name: choiceName(item), kind: item.assetKind, renderUrl: item.url, thumbUrl: item.thumbUrl,
    ownerNodeId: item.sourceNodeId, ownerResultId: item.ownerResultId, isHistoricalResult: item.isHistoricalResult }
}

function Caption({ item, time = item.timestamp }: { item: ReferenceChoice; time?: number }) {
  const { t, i18n } = useTranslation()
  const mins = time ? Math.max(0, Math.floor((Date.now() - time) / 60000)) : -1
  const age = mins < 0 ? null : mins < 1 ? t('assetLibrary.picker.quick.justNow')
    : mins < 60 ? t('assetLibrary.picker.quick.minutes', { count: mins })
    : mins < 1440 ? t('assetLibrary.picker.quick.hours', { count: Math.floor(mins / 60) })
    : mins < 10080 ? t('assetLibrary.picker.quick.days', { count: Math.floor(mins / 1440) })
    : new Date(time!).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' })
  return <span className="rp-caption">
    <span className="rp-name">{choiceName(item)}</span>
    <span className="rp-meta">
      {item.group === 'current' ? t(item.linked ? 'assetLibrary.picker.quick.linked' : 'assetLibrary.picker.quick.added')
        : t(originOf(item) === 'canvas' ? 'assetLibrary.mentionGroupCanvas' : 'assetLibrary.mentionGroupLibrary')}
      {age && <> · <time title={new Date(time!).toLocaleString()}>{age}</time></>}
    </span>
  </span>
}

function Thumb({ item, size = 28 }: { item: ReferenceChoice; size?: number }) {
  return <span className="rp-thumb">
    <AssetChoiceThumbnail media={preview(item)} className="rp-media" alt="" iconSize={22}
      profile={assetBrowserPreviewProfile(size, typeof window === 'undefined' ? 1 : window.devicePixelRatio)} />
    {item.assetKind === 'video' && <IconPlayerPlayFilled className="rp-video" size={18} />}
    {item.index !== undefined && <span className="rp-number">{item.index + 1}</span>}
  </span>
}

export function PickerItem({ row, active, compare, mention, limited, onActivate, onChoose, onVersions }: {
  row: ReferenceFamily; active: boolean; compare: boolean; mention: boolean; limited: boolean
  onActivate: () => void; onChoose: () => void; onVersions: () => void
}) {
  const { t } = useTranslation()
  const { cover: item, versions } = row
  const props = {
    className: 'rp-pick', title: limited ? t('assetLibrary.picker.typeLimitReached') : choiceName(item),
    'aria-label': choiceName(item), 'aria-current': active,
    'data-mention-item': mention ? item.key : undefined, 'data-mention-group': mention ? item.group : undefined,
    'data-asset-picker-item': mention ? undefined : item.key,
    'data-ref-source': originOf(item), 'data-limit': limited || undefined,
  }
  const body = <><Thumb item={item} size={compare ? 54 : 96} /><Caption item={item} time={versions[0].timestamp} /></>
  return <div className="rp-cell">
    {compare ? <button type="button" {...props} onClick={onActivate}>{body}</button>
      : <AssetPreviewButton {...props} media={preview(item)} onMouseEnter={onActivate} onClick={onChoose}>{body}</AssetPreviewButton>}
    {versions.length > 1 && <button className="rp-stack" type="button" data-picker-versions={item.key}
      aria-label={t('assetLibrary.picker.quick.versions', { name: choiceName(item), count: versions.length })}
      onClick={onVersions}><IconStack2 size={13} />{versions.length}</button>}
  </div>
}

export function PickerDetail({ row, selected, onVersion, onChoose, mention, onMove, more }: {
  row: ReferenceFamily; selected: ReferenceChoice; onVersion: (item: ReferenceChoice) => void
  onChoose: () => void; mention: boolean; more: boolean; onMove: (delta: number) => void
}) {
  const { t } = useTranslation()
  const { versions } = row
  const scroll = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const parent = scroll.current
    const current = parent?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (parent && current) parent.scrollLeft = current.offsetLeft - (parent.clientWidth - current.offsetWidth) / 2
  }, [selected.key])
  return <section className="rp-detail" aria-label={t('assetLibrary.picker.quick.compare')}>
    <div className="rp-preview" data-picker-preview={selected.key}>
      <HoverContent key={selected.url} media={preview(selected)} context="choice" />
    </div>
    <div className="rp-detail-footer">
      {more && <button type="button" className="rp-nav" onClick={() => onMove(-1)} aria-label={t('assetLibrary.picker.quick.previous')}><IconChevronLeft size={16}/></button>}
      <Caption item={selected} />
      {more && <button type="button" className="rp-nav" onClick={() => onMove(1)} aria-label={t('assetLibrary.picker.quick.next')}><IconChevronRight size={16}/></button>}
      <button type="button" className="rp-submit" data-picker-confirm onClick={onChoose}>
        {mention ? <span aria-hidden="true">@</span> : <IconPlus size={14}/>}
        {t(mention ? 'assetLibrary.picker.quick.insert' : 'assetLibrary.picker.quick.attach')}
      </button>
    </div>
    {versions.length > 1 && <div className="rp-versions" ref={scroll}
      onWheel={event => {
        const el = event.currentTarget
        if (!event.deltaX && el.scrollWidth > el.clientWidth) el.scrollLeft += event.deltaY
      }}>
      {versions.map((version, index) => {
        const primary = version.assetKind === 'image' ? t('assetLibrary.picker.quick.main') : t('assetLibrary.picker.quick.primary')
        return <button type="button" key={version.key} onClick={() => onVersion(version)}
          data-picker-version={version.key} aria-pressed={version.key === selected.key}
          title={(version.isHistoricalResult ? t('assetLibrary.picker.quick.history') : primary) +
            (version.timestamp ? ' · ' + new Date(version.timestamp).toLocaleString() : '')}>
          <Thumb item={version} />{t('assetLibrary.picker.quick.version', { number: versions.length - index })}{version.isHistoricalResult ? '' : ' ' + primary}
        </button>
      })}
    </div>}
  </section>
}
