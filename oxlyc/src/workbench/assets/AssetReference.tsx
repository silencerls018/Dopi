import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import AssetTile, { AssetAddTile, AssetEmptySlotTile } from './AssetTile'
import AssetPicker from './AssetPicker'
import AssetPickerPopover from './AssetPickerPopover'
import { AssetBrowserDialog } from './AssetBrowserDialog'
import type { AssetKind, AssetRef } from './assetTypes'
import { showInfoToast } from '../../utils/showInfoToast'
import { assetBrowserPreviewProfile } from './assetBrowserPreviewProfile'
import type { PreviewProfile } from '../../../electron/media/previewCacheContract'

// 节点侧的参考槽组件(P1.1,对齐样张 v4)。**声明式 slot 描述符驱动**(R5):一份 AssetSlot 声明「要几个
// 什么槽、单还是数组、是否连边、怎么编号」。值与边的写入逻辑留在调用方(复用已验证的 handleSlotAssignment
// /handleArrayAdd…),本组件只负责「呈现 + 回调」。
//
// 样张对齐(关键,别再做丑):**最少文字 / 形态自明**。
//   - 数组参考(角色图/视频/音频)**合并成一排方块 + 一个「+」**,无组标签、无 caption(编号靠 tile 上的徽标自明)。
//   - 单帧槽(首/尾帧、源视频)只有在**多于一个**时(首尾帧)才显小标签以区分;单个时不加标签(空态只一个虚线「+」)。

export type AssetSlot = {
  key: string
  label: string
  accept: AssetKind
  form: 'single' | 'array'
  persistAsEdge: boolean
  numbered: boolean
  max: number
  caption?: string
  /**
   * **面板分组 id**（档案声明，如 'reference_images' / 'custom_audio'）。
   * 有分组的数组槽**按组分区渲染**（各组一块、带标题与限制说明），不再合并成一行；
   * 没分组的数组槽保持旧行为（合并一行）。只影响面板呈现，不动 meta 存储与 wire 键。
   */
  group?: string
  /** 分组区块标题。 */
  groupLabel?: string
  /** 默认摆几个编号空位（占住编号位，让「第 N 号」在没放素材时也可见）。 */
  defaultCount?: number
  /** 限制说明文案（渲染在分组标题旁）。 */
  constraint?: string
}

type AssetReferenceProps = {
  slots: AssetSlot[]
  /** 每个槽当前值:单 → 缩略图 url(空串=空);数组 → url 列表(仅有 url 的显示项)。 */
  valuesByKey: Record<string, string | string[]>
  /** 数组槽**已占用位置数**(含连线 + pending 边,单源 resolveReferenceSlots.fills.length)。容量(能否再加)
   *  按它判,而非有 url 的显示数——否则被 pending 边占满的槽仍显示「+」却加不进去。无此 key → 退回按显示数。 */
  occupiedByKey?: Record<string, number> | Map<string, number>
  projectId: string | null
  videoReferences?: boolean
  openSlotKey: string
  uploadingSlotKey: string
  onTogglePicker: (key: string) => void
  onPick: (slot: AssetSlot, asset: AssetRef) => void
  onUpload: (slot: AssetSlot, file: File) => void
  onRemove: (slot: AssetSlot, index: number) => void
  /** 点 image 参考 tile → 在描述框插入 @ 引用 chip(主路径)。 */
  onInsertMention?: (url: string) => void
  /** 同槽内拖拽重排(from→to);跨槽(image/video/audio)由组件内 metaKey 守卫禁止。 */
  onReorder?: (slot: AssetSlot, from: number, to: number) => void
  /** 文本框右键「添加素材」触发器；递增时打开所有当前可用槽位的完整素材浏览器。 */
  browseAllRequest?: number
  compact?: boolean
  /** An image text-only mode may switch to its model-supported reference mode on Add. */
  onEmptyAdd?: () => void
  /**
   * 只读展示（节点折叠态预览用）：**与展开态画同一套参考栏**——同一顺序、同一编号、同一图标，
   * 只是不弹选择器 / 不许删 / 不许拖。同一节点在折叠态与展开态必须是同一种显示
   * （2026-11-01 用户反馈：同一个节点两种显示，编号还对不上）。
   */
  readOnly?: boolean
  /** 只读态点任意参考块时回调（例如激活编辑器）。 */
  onReferenceActivate?: () => void
}

// 合并后的数组参考行用这个伪 key 记展开状态。
const MERGED_ARRAY_KEY = '__refs__'
const ALL_AVAILABLE_KEY = '__all_available__'

function displayRef(url: string, kind: AssetKind, name: string): AssetRef {
  return { id: url, kind, name, renderUrl: url, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } }
}

function kindFromFile(file: File): AssetKind {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'image'
}

export default function AssetReference({
  slots, valuesByKey, occupiedByKey, projectId, videoReferences, openSlotKey, uploadingSlotKey,
  onTogglePicker, onPick, onUpload, onRemove, onInsertMention, onReorder, browseAllRequest = 0,
  compact = false, onEmptyAdd, readOnly = false, onReferenceActivate,
}: AssetReferenceProps): JSX.Element {
  const { t } = useTranslation()
  const dragRef = React.useRef<{ key: string; index: number } | null>(null)
  const pickerAnchorRef = React.useRef<HTMLButtonElement | null>(null)
  const layoutRef = React.useRef<HTMLDivElement>(null)
  const [previewProfile, setPreviewProfile] = React.useState<PreviewProfile>('thumbnail')
  const toggleFromButton = (key: string, event: React.MouseEvent<HTMLButtonElement>) => {
    pickerAnchorRef.current = event.currentTarget
    onTogglePicker(key)
  }
  React.useLayoutEffect(() => {
    const layout = layoutRef.current
    // Small canvas references retain the cheap profile. The expanded rail can
    // resize with its text and needs the same density-aware cache as the browser.
    if (!layout?.closest('[data-expanded-reference-rail]')) return
    const update = () => {
      const tile = layout.querySelector<HTMLElement>('[data-asset-reference-tile], [data-add-asset]')
      if (tile) setPreviewProfile(assetBrowserPreviewProfile(tile.getBoundingClientRect().width, window.devicePixelRatio))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(layout)
    window.addEventListener('resize', update)
    return () => { observer.disconnect(); window.removeEventListener('resize', update) }
  }, [])
  const [browserSlotKey, setBrowserSlotKey] = React.useState<string | null>(null)
  // 图块点击：只读态（折叠态预览）只负责「激活编辑器」，不插 chip；展开态优先插 @ chip。
  const tileClick = (url: string) => readOnly
    ? (onReferenceActivate ? () => onReferenceActivate() : undefined)
    : (onInsertMention ? () => onInsertMention(url) : onReferenceActivate ? () => onReferenceActivate() : undefined)
  const singleSlots = slots.filter((s) => s.form === 'single')
  const arraySlots = slots.filter((s) => s.form === 'array')
  const labelSingles = singleSlots.length > 1 // 首尾帧:两个单帧槽才需标签区分;单个时不加标签(样张態③)。

  // 槽**已占用位置数**：优先 occupiedByKey(含 pending 边)，无则退回有 url 的显示数(向后兼容)。
  const occupiedOf = (slot: AssetSlot): number => {
    const raw = valuesByKey[slot.key]
    const shown = Array.isArray(raw) ? raw.filter(Boolean).length : (typeof raw === 'string' && raw ? 1 : 0)
    const occ = occupiedByKey instanceof Map ? occupiedByKey.get(slot.key) : occupiedByKey?.[slot.key]
    return Math.max(occ ?? 0, shown)
  }

  // 分组数组槽（参考图片 / 自定义音频…）：按组分区渲染，不合并成一行。
  // 组内**不渲染任何文字**（组名 / 限制说明 / 计数都不显示）——这一块是图片区，
  // 放文字既没用又压画面（2026-11-01 用户确认：把该位置的显示删掉）。
  const groupedArraySlots = arraySlots.filter((slot) => Boolean(slot.group))
  const plainArraySlots = arraySlots.filter((slot) => !slot.group)
  const groups = Array.from(new Set(groupedArraySlots.map((slot) => slot.group as string))).map((groupId) => {
    const members = groupedArraySlots.filter((slot) => slot.group === groupId)
    return {
      id: groupId,
      slots: members,
    }
  })
  const arrayAccepts = Array.from(new Set(plainArraySlots.map((s) => s.accept)))
  const arrayTiles = plainArraySlots.flatMap((slot) => {
    const raw = valuesByKey[slot.key]
    const urls = (Array.isArray(raw) ? raw : []).filter(Boolean)
    return urls.map((url, index) => ({ slot, url, index }))
  })
  const arrayCanAdd = plainArraySlots.some((slot) => occupiedOf(slot) < slot.max)
  const arrayUploading = plainArraySlots.some((slot) => uploadingSlotKey === slot.key)
  // 已到上限的类型(该数组满)→ 在合并 picker 里灰显;点击仍走 onPick→handleArrayAdd 出「最多 N」toast。
  const atLimitKinds = plainArraySlots
    .filter((slot) => occupiedOf(slot) >= slot.max)
    .map((slot) => slot.accept)

  const routeByKind = (kind: AssetKind): AssetSlot => arraySlots.find((s) => s.accept === kind) ?? arraySlots[0]
  const openBrowser = (slotKey: string) => {
    setBrowserSlotKey(slotKey)
    onTogglePicker(slotKey)
  }
  const browserSlot = browserSlotKey && browserSlotKey !== MERGED_ARRAY_KEY
    && browserSlotKey !== ALL_AVAILABLE_KEY
    ? singleSlots.find((slot) => slot.key === browserSlotKey)
      || arraySlots.find((slot) => slot.key === browserSlotKey)
      || null
    : null
  const availableSlots = slots.filter((slot) => occupiedOf(slot) < slot.max)
  const browserAccept = browserSlotKey === MERGED_ARRAY_KEY
    ? arrayAccepts
    : browserSlotKey === ALL_AVAILABLE_KEY
      ? Array.from(new Set(availableSlots.map((slot) => slot.accept)))
      : browserSlot ? [browserSlot.accept] : []
  const browserRemainingByKind = browserAccept.reduce<Partial<Record<AssetKind, number>>>((result, kind) => {
    const candidates = browserSlotKey === MERGED_ARRAY_KEY
      ? arraySlots.filter((slot) => slot.accept === kind)
      : browserSlotKey === ALL_AVAILABLE_KEY
        ? availableSlots.filter((slot) => slot.accept === kind)
        : browserSlot && browserSlot.accept === kind ? [browserSlot] : []
    result[kind] = candidates.reduce((total, slot) => total + Math.max(0, slot.max - occupiedOf(slot)), 0)
    return result
  }, {})

  const lastBrowseAllRequestRef = React.useRef(0)
  React.useEffect(() => {
    if (!browseAllRequest || browseAllRequest === lastBrowseAllRequestRef.current) return
    lastBrowseAllRequestRef.current = browseAllRequest
    if (!slots.length) {
      showInfoToast(t('assetLibrary.picker.currentModeUnsupported'))
      return
    }
    if (!availableSlots.length) {
      showInfoToast(t('assetLibrary.picker.currentModeFull'))
      return
    }
    setBrowserSlotKey(ALL_AVAILABLE_KEY)
    onTogglePicker(ALL_AVAILABLE_KEY)
  }, [browseAllRequest, availableSlots, onTogglePicker, slots.length, t])

  const commitBrowserSelection = (assets: AssetRef[]) => {
    const commitAcrossSlots = (candidateSlots: AssetSlot[]) => {
      const remaining = new Map(candidateSlots.map((slot) => [slot.key, Math.max(0, slot.max - occupiedOf(slot))]))
      for (const asset of assets) {
        const slot = candidateSlots.find((candidate) => candidate.accept === asset.kind && (remaining.get(candidate.key) ?? 0) > 0)
        if (!slot) continue
        onPick(slot, asset)
        remaining.set(slot.key, (remaining.get(slot.key) ?? 0) - 1)
      }
    }
    if (browserSlotKey === MERGED_ARRAY_KEY) {
      commitAcrossSlots(arraySlots)
      return
    }
    if (browserSlotKey === ALL_AVAILABLE_KEY) {
      commitAcrossSlots(availableSlots)
      return
    }
    if (browserSlot) {
      for (const asset of assets.slice(0, Math.max(0, browserSlot.max - occupiedOf(browserSlot)))) onPick(browserSlot, asset)
    }
  }

  return (
    <div ref={layoutRef} data-asset-reference-layout className={cn('flex flex-col gap-[8px]')}>
      {compact && slots.length === 0 ? <AssetAddTile label={t('assetLibrary.addReference')}
        onClick={() => onEmptyAdd ? onEmptyAdd() : showInfoToast(t('assetLibrary.picker.currentModeUnsupported'))} /> : null}
      {/* 单帧槽(首/尾帧、源视频):横排并列,各一个方块;≥2 时(首尾帧)显小标签区分 */}
      {singleSlots.length > 0 ? (
        <div data-asset-reference-singles className={cn('flex flex-wrap items-start gap-[8px]')}>
          {singleSlots.map((slot) => {
            const raw = valuesByKey[slot.key]
            const url = typeof raw === 'string' ? raw : ''
            const isOpen = openSlotKey === slot.key
            return (
              <div key={slot.key} className={cn('relative flex flex-col gap-[4px]')}>
                {labelSingles ? <span className={cn('text-oxlyc-ink-60 text-micro leading-none')}>{slot.label}</span> : null}
                {url
                  ? <AssetTile asset={displayRef(url, slot.accept, slot.label)} previewProfile={previewProfile} onRemove={readOnly ? undefined : () => onRemove(slot, 0)} onClick={tileClick(url)} />
                  : <AssetAddTile label={t('assetLibrary.addNamed', { label: slot.label })} selected={isOpen} onClick={readOnly ? () => onReferenceActivate?.() : event => toggleFromButton(slot.key, event)} />}
                {isOpen && !readOnly ? (
                  <AssetPickerPopover anchorRef={pickerAnchorRef} onClose={() => onTogglePicker(slot.key)}>
                    <AssetPicker
                      videoReferences={videoReferences}
                      projectId={projectId}
                      accept={[slot.accept]}
                      uploading={uploadingSlotKey === slot.key}
                      onPick={(asset) => onPick(slot, asset)}
                      onUpload={(file) => onUpload(slot, file)}
                      onBrowseAll={() => openBrowser(slot.key)}
                    />
                  </AssetPickerPopover>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}

      {/* 分组数组参考（参考图片 / 自定义音频…）：每组一块，只排图，不显示任何文字 */}
      {groups.length > 0 ? (
        <div className={cn('flex flex-col gap-[8px]')}>
          {groups.map((group) => (
            <div key={group.id} data-asset-reference-group={group.id} className={cn('relative flex flex-col gap-[4px]')}>
              {/* 组标题行整行删掉：标题 / 限制说明 / 计数都不在这里显示（图片区不放文字）。 */}
              <div className={cn('flex flex-wrap items-center gap-[8px]')}>
                {group.slots.map((slot) => {
                  const raw = valuesByKey[slot.key]
                  const urls = (Array.isArray(raw) ? raw : []).filter(Boolean)
                  const occupied = occupiedOf(slot)
                  const isOpen = openSlotKey === slot.key
                  // 先摆出编号空位（默认槽位数），让「第 N 号」在没放素材时也看得见。
                  const emptyCount = compact ? 0 : Math.max(0, Math.min(slot.max, slot.defaultCount ?? 0) - urls.length)
                  return (
                    <React.Fragment key={slot.key}>
                      {urls.map((url, index) => (
                        <AssetTile
                          key={`${slot.key}-${url}-${index}`}
                          asset={displayRef(url, slot.accept, `${slot.label}${index + 1}`)}
                          previewProfile={previewProfile}
                          index={slot.numbered ? index + 1 : undefined}
                          onRemove={readOnly ? undefined : () => onRemove(slot, index)}
                          onClick={tileClick(url)}
                        />
                      ))}
                      {Array.from({ length: emptyCount }, (_, i) => (
                        <AssetEmptySlotTile
                          key={`${slot.key}-empty-${i}`}
                          index={slot.numbered ? urls.length + i + 1 : undefined}
                          label={t('assetLibrary.addNamed', { label: slot.label })}
                          onClick={readOnly ? () => onReferenceActivate?.() : (event) => toggleFromButton(slot.key, event)}
                        />
                      ))}
                      {occupied < slot.max ? (
                        <AssetAddTile
                          label={t('assetLibrary.addNamed', { label: slot.label })}
                          selected={isOpen}
                          onClick={readOnly ? () => onReferenceActivate?.() : (event) => toggleFromButton(slot.key, event)}
                        />
                      ) : null}
                      {isOpen && !readOnly ? (
                        <AssetPickerPopover anchorRef={pickerAnchorRef} onClose={() => onTogglePicker(slot.key)}>
                          <AssetPicker
                            videoReferences={videoReferences}
                            projectId={projectId}
                            accept={[slot.accept]}
                            uploading={uploadingSlotKey === slot.key}
                            onPick={(asset) => onPick(slot, asset)}
                            onUpload={(file) => onUpload(slot, file)}
                            onBrowseAll={() => openBrowser(slot.key)}
                          />
                        </AssetPickerPopover>
                      ) : null}
                    </React.Fragment>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* 无分组的数组参考:合并成一排方块 + 一个「+」(样张態①),无标签无 caption */}
      {plainArraySlots.length > 0 ? (
        <div className={cn('relative flex flex-col gap-[4px]')}>
          <div className={cn(compact ? 'node-inline-composer__array-row' : 'flex flex-wrap items-center gap-[8px]')}>
            {compact && arrayCanAdd ? <AssetAddTile label={t('assetLibrary.addReference')} selected={openSlotKey === MERGED_ARRAY_KEY} onClick={readOnly ? () => onReferenceActivate?.() : event => toggleFromButton(MERGED_ARRAY_KEY, event)} /> : null}
            <div className={compact ? 'node-inline-composer__reference-strip' : 'contents'} data-canvas-horizontal-content={compact ? 'true' : undefined}>
            {arrayTiles.map(({ slot, url, index }) => (
              <AssetTile
                key={`${slot.key}-${url}-${index}`}
                asset={displayRef(url, slot.accept, `${slot.label}${index + 1}`)}
                previewProfile={previewProfile}
                index={slot.numbered ? index + 1 : undefined}
                onRemove={readOnly ? undefined : () => onRemove(slot, index)}
                onClick={tileClick(url)}
                dragProps={onReorder ? {
                  draggable: true,
                  onDragStart: () => { dragRef.current = { key: slot.key, index } },
                  onDragOver: (e) => { e.preventDefault(); e.currentTarget.setAttribute('data-dragover', 'true') },
                  onDragLeave: (e) => { e.currentTarget.removeAttribute('data-dragover') },
                  onDrop: (e) => {
                    e.preventDefault()
                    e.currentTarget.removeAttribute('data-dragover')
                    const d = dragRef.current
                    dragRef.current = null
                    // 同 metaKey 守卫:只在同一槽(image/video/audio 各自数组)内重排,禁跨槽(合并行视觉相邻 ≠ 同数组)
                    if (d && d.key === slot.key && d.index !== index) onReorder(slot, d.index, index)
                  },
                  onDragEnd: () => { dragRef.current = null },
                } : undefined}
              />
            ))}
            </div>
            {!compact && arrayCanAdd ? (
              <AssetAddTile label={t('assetLibrary.addReference')} selected={openSlotKey === MERGED_ARRAY_KEY} onClick={readOnly ? () => onReferenceActivate?.() : event => toggleFromButton(MERGED_ARRAY_KEY, event)} />
            ) : null}
          </div>
          {openSlotKey === MERGED_ARRAY_KEY && !browserSlotKey && !readOnly ? (
            <AssetPickerPopover anchorRef={pickerAnchorRef} onClose={() => onTogglePicker(MERGED_ARRAY_KEY)}>
              <AssetPicker
                videoReferences={videoReferences}
                projectId={projectId}
                accept={arrayAccepts}
                uploading={arrayUploading}
                onPick={(asset) => onPick(routeByKind(asset.kind), asset)}
                onUpload={(file) => onUpload(routeByKind(kindFromFile(file)), file)}
                onBrowseAll={() => openBrowser(MERGED_ARRAY_KEY)}
                atLimitKinds={atLimitKinds}
              />
            </AssetPickerPopover>
          ) : null}
        </div>
      ) : null}
      {browserSlotKey ? (
        <AssetBrowserDialog
          videoReferences={videoReferences}
          projectId={projectId}
          accept={browserAccept}
          atLimitKinds={browserSlotKey === MERGED_ARRAY_KEY ? atLimitKinds : undefined}
          remainingByKind={browserRemainingByKind}
          onClose={() => setBrowserSlotKey(null)}
          onConfirm={commitBrowserSelection}
        />
      ) : null}
    </div>
  )
}
