import React from 'react'
import { IconCheck, IconTrash, IconUpload } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import {
  CANVAS_CURSOR_PRESETS,
  removeCustomCanvasCursor,
  resolveCanvasCursorCss,
  setCanvasCursorPreference,
  setCustomCanvasCursor,
  useCanvasCursorPreference,
  useCustomCanvasCursor,
} from '../generationCanvas/components/canvasCursorPreference'
import { CanvasCursorCard } from './CanvasCursorCard'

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
  const customCursor = useCustomCanvasCursor()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [error, setError] = React.useState('')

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
      <h3 className="mb-1.5 text-body-sm font-medium text-oxlyc-ink">{t('settings.general.canvasCursor')}</h3>
      <div className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">
        {t('settings.general.canvasCursorHint')}
      </div>
      <div className="grid grid-cols-2 gap-2 min-[680px]:grid-cols-3 min-[820px]:grid-cols-4 min-[1040px]:grid-cols-6">
        {CANVAS_CURSOR_PRESETS.map((option) => (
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
