import { Portal } from '@mantine/core'
import { IconCheck, IconRefresh, IconSearch, IconX } from '@tabler/icons-react'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import {
  CANVAS_CURSOR_PRESETS,
  type CanvasCursorCategoryId,
  hideCanvasCursorPreset,
  restoreHiddenCanvasCursorPresets,
  setCanvasCursorPreference,
  useCanvasCursorPreference,
  useHiddenCanvasCursorIds,
} from '../generationCanvas/components/canvasCursorPreference'

type BrowserCategory = 'all' | CanvasCursorCategoryId

const CATEGORIES: BrowserCategory[] = [
  'all', 'animal', 'pixel', 'anime', 'future', 'cute', 'minimal', 'dark', 'colorful', 'apple',
]

type Props = {
  opened: boolean
  onClose: () => void
}

export function CanvasCursorBrowserDialog({ opened, onClose }: Props): JSX.Element | null {
  const { t } = useTranslation()
  const selected = useCanvasCursorPreference()
  const hiddenIds = useHiddenCanvasCursorIds()
  const [category, setCategory] = React.useState<BrowserCategory>('all')
  const [query, setQuery] = React.useState('')

  React.useEffect(() => {
    if (!opened) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, opened])

  const hidden = React.useMemo(() => new Set(hiddenIds), [hiddenIds])
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const cursors = CANVAS_CURSOR_PRESETS.filter((preset) => {
    if (hidden.has(preset.id)) return false
    if (category !== 'all' && !preset.categories.includes(category)) return false
    if (!normalizedQuery) return true
    return `${preset.name} ${preset.source}`.toLocaleLowerCase().includes(normalizedQuery)
  })

  if (!opened) return null

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 p-[3vh] backdrop-blur-sm"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="canvas-cursor-browser-title"
          className="flex h-[94vh] w-[94vw] max-w-[1380px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-oxlyc-paper shadow-2xl"
        >
          <header className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
            <div>
              <h2 id="canvas-cursor-browser-title" className="m-0 text-lg font-semibold text-white">
                {t('settings.general.canvasCursorBrowseTitle')}
              </h2>
              <p className="mb-0 mt-1 text-sm text-white/45">
                {t('settings.general.canvasCursorBrowseHint', { count: CANVAS_CURSOR_PRESETS.length })}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('settings.general.canvasCursorBrowseClose')}
              className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-white/[0.06] text-white/65 hover:bg-white/10 hover:text-white"
            >
              <IconX size={18} stroke={1.7} />
            </button>
          </header>

          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-6 py-3">
            {CATEGORIES.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setCategory(item)}
                className={cn(
                  'h-8 cursor-pointer rounded-full border px-3 text-sm transition-colors',
                  category === item
                    ? 'border-white/25 bg-white text-black'
                    : 'border-white/10 bg-white/[0.035] text-white/60 hover:bg-white/[0.08] hover:text-white',
                )}
              >
                {t(`settings.general.canvasCursorCategories.${item}`)}
              </button>
            ))}
            <label className="ml-auto flex h-9 min-w-[220px] items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 text-white/40 focus-within:border-white/25">
              <IconSearch size={16} stroke={1.7} aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder={t('settings.general.canvasCursorSearch')}
                className="min-w-0 flex-1 border-0 bg-transparent text-sm text-white outline-none placeholder:text-white/30"
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {cursors.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                {cursors.map((option) => {
                  const active = selected === option.id
                  return (
                    <div
                      key={option.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={active}
                      onClick={() => setCanvasCursorPreference(option.id)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return
                        event.preventDefault()
                        setCanvasCursorPreference(option.id)
                      }}
                      className={cn(
                        'group relative flex min-h-[154px] cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border px-3 py-4 text-center transition-all',
                        active
                          ? 'border-white/45 bg-white/[0.11] shadow-[0_0_0_1px_rgba(255,255,255,0.08)]'
                          : 'border-white/[0.08] bg-white/[0.035] hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.07]',
                      )}
                      style={{ cursor: option.css }}
                    >
                      {option.id !== 'system' ? (
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={t('settings.general.canvasCursorDelete', { name: option.name })}
                          onClick={(event) => {
                            event.stopPropagation()
                            hideCanvasCursorPreset(option.id)
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter' && event.key !== ' ') return
                            event.preventDefault()
                            event.stopPropagation()
                            hideCanvasCursorPreset(option.id)
                          }}
                          className="absolute right-2 top-2 grid size-7 cursor-pointer place-items-center rounded-full bg-black/30 text-white/35 opacity-0 transition-opacity hover:bg-oxlyc-danger/20 hover:text-oxlyc-danger group-hover:opacity-100 group-focus-visible:opacity-100"
                        >
                          <IconX size={15} stroke={1.8} />
                        </span>
                      ) : null}
                      {active ? (
                        <span className="absolute left-2 top-2 grid size-6 place-items-center rounded-full bg-white text-black">
                          <IconCheck size={14} stroke={2} aria-hidden="true" />
                        </span>
                      ) : null}
                      <div className="grid size-[70px] place-items-center rounded-2xl bg-white/[0.055]">
                        <img src={option.preview} className="size-12 object-contain" alt="" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 max-w-full">
                        <div className="truncate text-sm text-white/90">
                          {option.id === 'system' ? t('settings.general.canvasCursorPresets.system') : option.name}
                        </div>
                        <div className="mt-1 truncate text-xs text-white/35">{option.source}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="grid h-full min-h-[260px] place-items-center text-sm text-white/40">
                {t('settings.general.canvasCursorEmpty')}
              </div>
            )}
          </div>

          <footer className="flex shrink-0 items-center justify-between border-t border-white/10 px-6 py-3 text-xs text-white/35">
            <span>{t('settings.general.canvasCursorVisibleCount', { count: cursors.length })}</span>
            {hiddenIds.length ? (
              <button
                type="button"
                onClick={restoreHiddenCanvasCursorPresets}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs text-white/65 hover:bg-white/[0.08] hover:text-white"
              >
                <IconRefresh size={14} stroke={1.7} aria-hidden="true" />
                {t('settings.general.canvasCursorRestoreDeleted', { count: hiddenIds.length })}
              </button>
            ) : null}
          </footer>
        </section>
      </div>
    </Portal>
  )
}
