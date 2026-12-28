import React from 'react'
import { IconCheck, IconTrash, IconUpload } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import {
  CANVAS_CURSOR_COLLECTIONS,
  CANVAS_CURSOR_PRESETS,
  removeCustomCanvasCursor,
  resolveCanvasCursorCss,
  setCanvasCursorPreference,
  setCustomCanvasCursor,
  useCanvasCursorPreference,
  useCustomCanvasCursor,
} from '../generationCanvas/components/canvasCursorPreference'
import { CanvasCursorCard } from './CanvasCursorCard'
import './canvasCursorGallery.css'

const MAX_SOURCE_BYTES = 5 * 1024 * 1024
const NORMALIZED_SIZE = 64
const ARTWORK_SIZE = 56

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read-failed'))
    reader.onload = () => resolve(String(reader.result || ''))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('decode-failed'))
    image.src = src
  })
}

async function normalizeCursorFile(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > MAX_SOURCE_BYTES) {
    throw new Error('unsupported')
  }
  const image = await loadImage(await readFileAsDataUrl(file))
  const scale = Math.min(1, ARTWORK_SIZE / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = NORMALIZED_SIZE
  canvas.height = NORMALIZED_SIZE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('canvas-unavailable')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 4, 4, width, height)
  return canvas.toDataURL('image/png')
}

export function CanvasCursorSection(): React.JSX.Element {
  const { t } = useTranslation()
  const selected = useCanvasCursorPreference()
  const customCursor = useCustomCanvasCursor()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [error, setError] = React.useState('')
  const familyName = React.useId()
  const activePreset = CANVAS_CURSOR_PRESETS.find(preset => preset.id === selected)
  // Only picking a cursor changes the saved preference. Browsing collections is a preview.
  const [collection, setCollection] = React.useState(() =>
    CANVAS_CURSOR_COLLECTIONS.find(group => group.id === activePreset?.collection) ?? CANVAS_CURSOR_COLLECTIONS[0],
  )
  const activeName = activePreset
    ? t(`settings.general.canvasCursorPresets.${activePreset.id}`)
    : t('settings.general.canvasCursorCustom')

  const upload = async (file: File) => {
    setError('')
    try {
      setCustomCanvasCursor(await normalizeCursorFile(file))
    } catch {
      setError(t('settings.general.canvasCursorUploadError'))
    }
  }

  return (
    <div data-canvas-cursor-settings className="mt-5 border-t border-oxlyc-line pt-4">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h3 className="flex items-center gap-2 text-body-sm font-medium text-oxlyc-ink">
          {t('settings.general.canvasCursor')}
          <span className="text-caption font-normal text-oxlyc-ink-60">
            {t('settings.general.canvasCursorCount', { total: CANVAS_CURSOR_PRESETS.length })}
          </span>
        </h3>
        <div className="flex items-center gap-1.5 text-caption text-oxlyc-ink-60" role="status">
          {t('settings.general.canvasCursorActive')}
          <img className="size-5 object-contain" src={activePreset?.preview ?? customCursor ?? undefined} alt="" draggable={false} />
          <span className="font-medium text-oxlyc-ink">{activeName}</span>
        </div>
      </div>
      <div className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">
        {t('settings.general.canvasCursorHint')}
      </div>
      <div className="cursor-collections text-caption" role="radiogroup" aria-label={t('settings.general.canvasCursorStyle')}>
        {CANVAS_CURSOR_COLLECTIONS.map(group => (
          <label key={group.id}>
            <input
              type="radio"
              name={familyName}
              value={group.id}
              checked={collection === group}
              onChange={() => setCollection(group)}
            />
            <img src={group.cover} alt="" draggable={false} />
            {t(`settings.general.canvasCursorStyles.${group.id}`)}
          </label>
        ))}
      </div>
      <div className="cursor-gallery" data-cursor-collection={collection.id}>
        {collection.presets.map((option) => (
          <CanvasCursorCard key={option.id} option={option} active={selected === option.id} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 text-caption text-oxlyc-ink-80 hover:bg-oxlyc-ink-05"
        >
          <IconUpload size={14} stroke={1.7} aria-hidden="true" />
          {t('settings.general.canvasCursorUpload')}
        </button>
        {customCursor && (
          <button
            type="button"
            aria-pressed={selected === 'custom'}
            onClick={() => setCanvasCursorPreference('custom')}
            style={{ cursor: resolveCanvasCursorCss('custom', customCursor) }}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border px-2 text-caption',
              selected === 'custom'
                ? 'border-oxlyc-accent bg-oxlyc-accent/10 text-oxlyc-accent'
                : 'border-oxlyc-line text-oxlyc-ink-80 hover:bg-oxlyc-ink-05',
            )}
          >
            <img src={customCursor} className="size-6 object-contain" alt="" />
            {t('settings.general.canvasCursorCustom')}
            {selected === 'custom' && <IconCheck size={14} aria-hidden="true" />}
          </button>
        )}
        {customCursor ? (
          <button
            type="button"
            onClick={removeCustomCanvasCursor}
            className="inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border-0 bg-transparent px-2 text-caption text-oxlyc-danger cursor-pointer hover:bg-oxlyc-danger/10"
          >
            <IconTrash size={14} stroke={1.7} aria-hidden="true" />
            {t('settings.general.canvasCursorRemove')}
          </button>
        ) : null}
        <span className="text-caption leading-relaxed text-oxlyc-ink-40">
          {t('settings.general.canvasCursorUploadHint')}
        </span>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            if (file) void upload(file)
            event.currentTarget.value = ''
          }}
        />
      </div>
      {error ? <div className="mt-1.5 text-caption text-oxlyc-danger">{error}</div> : null}
    </div>
  )
}
