import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconEye, IconEyeOff, IconFolder, IconFolderOpen, IconMusic, IconPhoto, IconPlayerPlayFilled, IconTrash } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design'
import { AssetThumb } from './AssetTile'
import { AssetBrowserThumb } from './AssetBrowserThumb'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import type { AssetKind, AssetRef } from './assetTypes'
import { isAssetGridActivationKey, type AssetGridActivationEvent } from './assetLibraryUsage'
import { ASSET_KIND_FILTER_VALUES, FILTER_OPTIONS, type FilterValue } from './assetLibraryPanelFilters'
import type { OxlycLocalAssetTarget } from '../../media/oxlycLocalAssetUrl'

export type AssetLibraryContextMenuState = {
  asset: AssetRef
  x: number
  y: number
  revealTarget: OxlycLocalAssetTarget
}

export function AssetLibraryContextMenu({
  menu,
  onClose,
}: {
  menu: AssetLibraryContextMenuState
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className="fixed z-[120] min-w-52 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-1.5 shadow-oxlyc-lg"
      style={{
        left: Math.max(8, Math.min(menu.x, window.innerWidth - 224)),
        top: Math.max(8, Math.min(menu.y, window.innerHeight - 54)),
      }}
      role="menu"
      aria-label={menu.asset.name}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05"
        role="menuitem"
        onClick={() => {
          void getDesktopBridge()?.workspace.revealFile(menu.revealTarget)
          onClose()
        }}
      >
        <IconFolderOpen size={15} stroke={1.9} aria-hidden="true" />
        {t('generationCommon.nodeTag.revealFile')}
      </button>
    </div>
  )
}

const KIND_LABEL_KEY: Record<AssetKind, string> = {
  image: 'assetLibrary.image',
  video: 'assetLibrary.video',
  audio: 'assetLibrary.audio',
}

const KIND_ICON: Record<AssetKind, typeof IconPhoto> = {
  image: IconPhoto,
  video: IconPlayerPlayFilled,
  audio: IconMusic,
}

function AssetKindBadge({ kind, compact = false }: { kind: AssetKind; compact?: boolean }): JSX.Element {
  const { t } = useTranslation()
  const Icon = KIND_ICON[kind]
  return (
    <span
      className={cn(
        'absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full',
        'bg-oxlyc-ink text-oxlyc-paper shadow-oxlyc-sm',
        compact ? 'px-1.5 py-0.5 text-micro leading-none' : 'px-2 py-0.5 text-micro leading-none',
      )}
    >
      <Icon size={compact ? 10 : 11} stroke={1.8} aria-hidden="true" />
      {t(KIND_LABEL_KEY[kind])}
    </span>
  )
}

export function AssetKindFilterMenu({
  selectedKinds,
  counts,
  setNodeRef,
  onToggleKind,
  onShowAll,
}: {
  selectedKinds: ReadonlySet<AssetKind>
  counts: ReadonlyMap<FilterValue, number>
  setNodeRef: (node: HTMLDivElement | null) => void
  onToggleKind: (kind: AssetKind) => void
  onShowAll: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const allSelected = ASSET_KIND_FILTER_VALUES.every((kind) => selectedKinds.has(kind))

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'absolute right-0 top-[calc(100%+6px)] z-[5] rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper',
        'p-2 shadow-oxlyc-lg',
      )}
      style={{ width: 176 }}
      role="dialog"
      aria-label={t('assetLibrary.kindFilter')}
    >
      <div className="grid gap-0.5" role="listbox" aria-label={t('assetLibrary.kinds')} aria-multiselectable="true">
        {FILTER_OPTIONS.map((option) => {
          const kind = option.value === 'all' ? null : option.value
          const count = counts.get(option.value) ?? 0
          const selected = kind === null ? allSelected : selectedKinds.has(kind)
          const EyeIcon = selected ? IconEye : IconEyeOff
          const muted = count === 0 && !selected
          return (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={selected}
              className={cn(
                'grid h-8 items-center gap-2 rounded-oxlyc-sm border-0 px-1.5',
                'bg-transparent text-left text-caption transition-colors duration-[var(--oxlyc-transition-fast)]',
                'cursor-pointer text-oxlyc-ink-65 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
                muted && 'text-oxlyc-ink-35',
                selected && 'bg-oxlyc-accent-soft font-semibold text-oxlyc-accent',
              )}
              style={{ gridTemplateColumns: '20px minmax(42px, 1fr) auto' }}
              onClick={kind === null ? onShowAll : () => onToggleKind(kind)}
            >
              <EyeIcon size={15} stroke={1.8} aria-hidden="true" />
              <span className="min-w-0 whitespace-nowrap">{t(option.labelKey)}</span>
              <span
                className={cn(
                  'min-w-7 justify-self-end rounded-oxlyc-sm px-1.5 py-0.5 text-center text-micro leading-none tabular-nums',
                  selected
                    ? 'bg-oxlyc-paper text-oxlyc-accent'
                    : muted
                      ? 'text-oxlyc-ink-30'
                      : 'bg-oxlyc-ink-05 text-oxlyc-ink-45',
                )}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// 文件夹瓦片（素材面收敛 2026-07-22 转正）：排网格最前,点击进入;素材拖到瓦片上=归属进夹。
export function FolderGridCell({
  id,
  label,
  count,
  compact = false,
  manageable = true,
  onOpen,
  onDelete,
  onDropAssets,
}: {
  id: string
  label: string
  count: number
  compact?: boolean
  manageable?: boolean
  onOpen: (folderId: string) => void
  onDelete: (folderId: string) => void
  onDropAssets: (folderId: string, event: React.DragEvent<HTMLDivElement>) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = React.useState(false)
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={t('assetLibrary.openFolder', { label })}
      className={cn(
        'group relative flex flex-col items-center justify-center gap-1 overflow-hidden rounded-oxlyc-sm border bg-oxlyc-paper',
        'cursor-pointer transition-[border-color,background,box-shadow] duration-[var(--oxlyc-transition-fast)]',
        compact ? 'mb-2.5 h-[92px] w-full' : 'aspect-square',
        dragOver ? 'border-oxlyc-accent bg-oxlyc-accent-soft shadow-oxlyc-md' : 'border-oxlyc-line hover:border-oxlyc-ink-20 hover:bg-oxlyc-ink-05',
      )}
      style={compact ? { breakInside: 'avoid' } : undefined}
      onClick={() => onOpen(id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') onOpen(id)
      }}
      onDragOver={(event) => {
        if (!manageable) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        if (!manageable) return
        setDragOver(false)
        onDropAssets(id, event)
      }}
    >
      <IconFolder size={compact ? 22 : 26} stroke={1.6} className={cn(dragOver ? 'text-oxlyc-accent' : 'text-oxlyc-ink-45')} aria-hidden="true" />
      <span className="max-w-[90%] truncate text-caption text-oxlyc-ink">{label}</span>
      <span className="text-micro tabular-nums text-oxlyc-ink-40">{count}</span>
      {manageable ? <button
        type="button"
        className={cn(
          'absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-oxlyc-sm border-0 bg-transparent',
          'cursor-pointer text-transparent transition-colors duration-[var(--oxlyc-transition-fast)]',
          'hover:bg-workbench-danger-soft hover:text-workbench-danger group-hover:text-oxlyc-ink-40',
        )}
        aria-label={t('assetLibrary.deleteFolder', { label })}
        title={t('assetLibrary.deleteFolderHint')}
        onClick={(event) => {
          event.stopPropagation()
          onDelete(id)
        }}
      >
        <IconTrash size={13} stroke={2} aria-hidden="true" />
      </button> : null}
    </div>
  )
}

// 新建文件夹内联输入（Enter 建 / Esc 收）——Electron 无 window.prompt,就地小表单。
export function NewFolderInput({
  onCreate,
  onCancel,
}: {
  onCreate: (label: string) => void
  onCancel: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const inputRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    inputRef.current?.focus()
  }, [])
  return (
    <input
      ref={inputRef}
      type="text"
      placeholder={t('assetLibrary.newFolderPlaceholder')}
      aria-label={t('assetLibrary.newFolderNameAria')}
      className={cn(
        'h-8 w-36 rounded-oxlyc-sm border border-oxlyc-accent bg-oxlyc-paper px-2 text-caption text-oxlyc-ink outline-none',
      )}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          const value = event.currentTarget.value.trim()
          if (value) onCreate(value)
          onCancel()
        }
        if (event.key === 'Escape') onCancel()
      }}
      onBlur={onCancel}
    />
  )
}

export const AssetGridCell = React.memo(function AssetGridCell({
  asset,
  compact = false,
  selected = false,
  selectable = false,
  draggable = true,
  dragHint: dragHintProp,
  onSelect,
  onDragStartAsset,
  onPreview,
  onDelete,
  onContextMenuAsset,
}: {
  asset: AssetRef
  compact?: boolean
  selected?: boolean
  selectable?: boolean
  draggable?: boolean
  dragHint?: string
  onSelect?: (asset: AssetRef, event: AssetGridActivationEvent) => void
  onDragStartAsset?: (asset: AssetRef, event: React.DragEvent<HTMLDivElement>) => void
  /** 双击放大预览（#52）；缺省则不响应双击。 */
  onPreview?: (asset: AssetRef) => void
  /** 结果级删除；只删这一张/这一段，不删除承载它的画布节点。 */
  onDelete?: (asset: AssetRef) => void
  /** 素材库右键菜单；由面板统一提供“在文件资源管理器中打开”等动作。 */
  onContextMenuAsset?: (asset: AssetRef, event: React.MouseEvent<HTMLDivElement>) => void
}): JSX.Element {
  const { t } = useTranslation()
  const handleDragStart = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!draggable || !onDragStartAsset) {
      event.preventDefault()
      return
    }
    onDragStartAsset(asset, event)
  }, [asset, draggable, onDragStartAsset])
  const handleClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    onSelect?.(asset, event)
  }, [asset, onSelect])
  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onSelect || !isAssetGridActivationKey(event.key)) return
    event.preventDefault()
    onSelect(asset, {
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      detail: 1,
    })
  }, [asset, onSelect])
  const handleDoubleClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    onPreview?.(asset)
  }, [asset, onPreview])
  const dragHint = dragHintProp ?? (draggable
    ? asset.kind === 'audio' ? t('assetLibrary.dragAudio') : t('assetLibrary.dragCanvas')
    : t('assetLibrary.selectableProjectAsset'))
  const check = selectable ? (
    <span
      className={cn(
        'absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-pill border shadow-oxlyc-sm',
        selected
          ? 'border-oxlyc-accent bg-oxlyc-accent text-oxlyc-paper'
          : 'border-oxlyc-line bg-oxlyc-paper/85 text-transparent group-hover:text-oxlyc-ink-40',
      )}
      aria-hidden="true"
    >
      <IconCheck size={12} stroke={2.4} />
    </span>
  ) : null
  const deleteButton = onDelete ? (
    <button
      type="button"
      className={cn(
        'absolute right-1.5 top-1.5 z-[2] grid size-6 place-items-center rounded-oxlyc-sm border border-workbench-danger/20',
        'bg-oxlyc-paper text-workbench-danger shadow-oxlyc-sm opacity-0 transition-[opacity,background] duration-[var(--oxlyc-transition-fast)]',
        'hover:bg-workbench-danger-soft focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-workbench-danger/25',
        'group-hover:opacity-100',
      )}
      aria-label={t('assetLibrary.deleteNamed', { name: asset.name })}
      title={t('assetLibrary.deleteProjectAsset')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onDelete(asset)
      }}
    >
      <IconTrash size={13} stroke={2} aria-hidden="true" />
    </button>
  ) : null

  if (asset.kind === 'audio') return <div data-audio-asset-row="true" draggable={draggable}
    className={cn('group relative w-full rounded-oxlyc', selected && 'ring-2 ring-oxlyc-accent')}
    style={{ height: 96, columnSpan: 'all', marginBottom: compact ? 10 : 0 }} role="group" aria-label={asset.name} tabIndex={0}
    onClick={handleClick} onKeyDown={handleKeyDown} onDoubleClick={handleDoubleClick} onDragStart={handleDragStart}
    onContextMenu={event => onContextMenuAsset?.(asset, event)}>
    <AudioWaveformPlayer url={asset.renderUrl} title={asset.name} />{deleteButton}
  </div>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {compact ? (
          <div
            draggable={draggable}
            onClick={onSelect ? handleClick : undefined}
            onKeyDown={onSelect ? handleKeyDown : undefined}
            onDoubleClick={onPreview ? handleDoubleClick : undefined}
            onContextMenu={onContextMenuAsset ? (event) => onContextMenuAsset(asset, event) : undefined}
            onDragStart={handleDragStart}
            className={cn(
              'group relative mb-2.5 inline-block w-full overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper align-top',
              'shadow-oxlyc-sm transition-[border-color,box-shadow,transform] duration-[var(--oxlyc-transition-fast)]',
              'hover:border-oxlyc-ink-20 hover:shadow-oxlyc-md',
              draggable ? 'cursor-grab active:cursor-grabbing' : selectable ? 'cursor-pointer' : 'cursor-default',
              selected && 'border-oxlyc-accent shadow-oxlyc-md ring-2 ring-oxlyc-accent ring-offset-1 ring-offset-oxlyc-paper',
            )}
            style={{ breakInside: 'avoid' }}
            role={onSelect ? 'button' : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={onSelect ? asset.name : undefined}
            aria-selected={selectable ? selected : undefined}
          >
            <div className="relative overflow-hidden bg-oxlyc-ink-05">
              {asset.kind === 'image' ? (
                <AssetThumb asset={asset} previewProfile="browser" imageClassName="block h-auto w-full object-contain" />
              ) : (
                <div className="relative h-[96px] min-h-[86px]">
                  <AssetThumb asset={asset} previewProfile="browser" playSize={19} />
                </div>
              )}
              {/* 视频已有后来加入的中央圆形播放按钮；旧角标也带播放图标，小卡片上会叠在一起。 */}
              {asset.kind !== 'video' ? <AssetKindBadge kind={asset.kind} compact /> : null}
              {check}
              {deleteButton}
            </div>
          </div>
        ) : (
          <div
            draggable={draggable}
            onClick={onSelect ? handleClick : undefined}
            onKeyDown={onSelect ? handleKeyDown : undefined}
            onDoubleClick={onPreview ? handleDoubleClick : undefined}
            onContextMenu={onContextMenuAsset ? (event) => onContextMenuAsset(asset, event) : undefined}
            onDragStart={handleDragStart}
            className={cn(
              'group relative flex aspect-square items-center justify-center overflow-hidden rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05',
              draggable ? 'cursor-grab active:cursor-grabbing' : selectable ? 'cursor-pointer' : 'cursor-default',
              selected && 'border-oxlyc-accent ring-2 ring-oxlyc-accent ring-offset-1 ring-offset-oxlyc-paper',
            )}
            role={onSelect ? 'button' : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={onSelect ? asset.name : undefined}
            aria-selected={selectable ? selected : undefined}
          >
            <AssetBrowserThumb asset={asset} active tileSize={160} playSize={22} />
            {asset.kind !== 'video' ? <AssetKindBadge kind={asset.kind} /> : null}
            {check}
            {deleteButton}
            <span className="absolute bottom-0 left-0 right-0 truncate bg-gradient-to-t from-[oklch(0_0_0/0.6)] to-transparent px-1.5 pb-1 pt-2.5 text-micro text-oxlyc-paper">
              {asset.name}
            </span>
          </div>
        )}
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-56 whitespace-normal leading-snug">
        {asset.name} · {dragHint}
      </TooltipContent>
    </Tooltip>
  )
})
