import React from 'react'
import { IconCheck, IconChevronRight, IconTrash, IconUpload } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import {
  CANVAS_CURSOR_PRESETS,
  FEATURED_CANVAS_CURSOR_PRESETS,
  readCustomCanvasCursor,
  removeCustomCanvasCursor,
  setCanvasCursorPreference,
  setCustomCanvasCursor,
  useCanvasCursorPreference,
  useHiddenCanvasCursorIds,
} from '../generationCanvas/components/canvasCursorPreference'
import { CanvasCursorBrowserDialog } from './CanvasCursorBrowserDialog'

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

export function CanvasCursorSection(): JSX.Element {
  const { t } = useTranslation()
  const selected = useCanvasCursorPreference()
  const customCursor = readCustomCanvasCursor()
  const hiddenCursorIds = useHiddenCanvasCursorIds()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [error, setError] = React.useState('')
  const [browserOpened, setBrowserOpened] = React.useState(false)
  const visibleFeatured = FEATURED_CANVAS_CURSOR_PRESETS.filter(
    (option) => option.id === 'system' || !hiddenCursorIds.includes(option.id),
  )

  const upload = async (file: File) => {
    setError('')
    try {
      setCustomCanvasCursor(await normalizeCursorFile(file))
    } catch {
      setError(t('settings.general.canvasCursorUploadError'))
    }
  }

  return (
    <div className="mt-5 border-t border-oxlyc-line pt-4">
      <div className="mb-1.5 text-body-sm text-oxlyc-ink">{t('settings.general.canvasCursor')}</div>
      <div className="mb-3 text-caption leading-relaxed text-oxlyc-ink-40">
        {t('settings.general.canvasCursorHint')}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {visibleFeatured.map((option) => {
          const active = selected === option.id
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => setCanvasCursorPreference(option.id)}
              className={cn(
                'relative flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-oxlyc-sm border px-2 py-2 cursor-pointer transition-colors',
                active
                  ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-ink'
                  : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
              )}
            >
              <img src={option.preview} className="size-9 object-contain" alt="" aria-hidden="true" />
              <span className="text-caption">{t(`settings.general.canvasCursorPresets.${option.id}`)}</span>
              {active ? <IconCheck className="absolute right-2 top-2" size={13} stroke={1.8} aria-hidden="true" /> : null}
            </button>
          )
        })}
        {customCursor ? (
          <button
            type="button"
            aria-pressed={selected === 'custom'}
            onClick={() => setCanvasCursorPreference('custom')}
            className={cn(
              'relative flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-oxlyc-sm border px-2 py-2 cursor-pointer transition-colors',
              selected === 'custom'
                ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-ink'
                : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
            )}
          >
            <img src={customCursor} className="size-9 object-contain" alt="" aria-hidden="true" />
            <span className="text-caption">{t('settings.general.canvasCursorCustom')}</span>
            {selected === 'custom' ? <IconCheck className="absolute right-2 top-2" size={13} stroke={1.8} aria-hidden="true" /> : null}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => setBrowserOpened(true)}
        className="mt-3 flex h-10 w-full cursor-pointer items-center justify-between rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 text-caption text-oxlyc-ink-70 hover:bg-oxlyc-ink-05"
      >
        <span>{t('settings.general.canvasCursorBrowse')}</span>
        <span className="inline-flex items-center gap-1 text-oxlyc-ink-40">
          {t('settings.general.canvasCursorBrowseCount', { count: CANVAS_CURSOR_PRESETS.length })}
          <IconChevronRight size={15} stroke={1.7} aria-hidden="true" />
        </span>
      </button>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 text-caption text-oxlyc-ink-70 cursor-pointer hover:bg-oxlyc-ink-05"
        >
          <IconUpload size={14} stroke={1.7} aria-hidden="true" />
          {t('settings.general.canvasCursorUpload')}
        </button>
        {customCursor ? (
          <button
            type="button"
            onClick={removeCustomCanvasCursor}
            className="inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border-0 bg-transparent px-2 text-caption text-workbench-danger cursor-pointer hover:bg-workbench-danger-soft"
          >
            <IconTrash size={14} stroke={1.7} aria-hidden="true" />
            {t('settings.general.canvasCursorRemove')}
          </button>
        ) : null}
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
      <div className="mt-2 text-micro leading-relaxed text-oxlyc-ink-40">
        {t('settings.general.canvasCursorUploadHint')}
      </div>
      {error ? <div className="mt-1.5 text-caption text-workbench-danger">{error}</div> : null}
      <CanvasCursorBrowserDialog opened={browserOpened} onClose={() => setBrowserOpened(false)} />
    </div>
  )
}
