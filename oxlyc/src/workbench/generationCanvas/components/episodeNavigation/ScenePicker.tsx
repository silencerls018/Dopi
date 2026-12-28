import React, { useLayoutEffect, useRef, useState } from 'react'
import { IconArrowLeft, IconCheck, IconChevronLeft, IconChevronRight, IconFolders, IconMovie, IconPlus } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { SceneCanvasLabel } from '../../../project/SceneCanvasLabel'
import { ScenePreview } from './ScenePreview'
import { SceneGenerationMark, SceneGenerationSummary } from './SceneGenerationMark'
import { generationDescription, generationMark } from './generationLabels'
import type { GenerationSummary } from './sceneGeneration'
import { numberIndex, pickerLayout, type Choice } from './navigationModel'

type Props = {
  directory: boolean
  label: string
  choices: Choice[]
  generation: ReadonlyMap<string, GenerationSummary>
  currentKey?: string
  initialKey?: string
  width: number
  touch: boolean
  onPick: (key: string) => void
  onBack?: () => void
  onCreate: () => void
}

function titleOf(item: Choice) {
  return item.detail ? item.label + ' · ' + item.detail : item.label
}

export function ScenePicker({ directory, label, choices, generation, currentKey, initialKey, width, touch, onPick, onBack, onCreate }: Props) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(initialKey ?? currentKey)
  const [hovered, setHovered] = useState<string>()
  const [digits, setDigits] = useState('')
  const wheelAt = useRef(-500)
  const wantFocus = useRef(true)
  const { grid, cols, pageSize } = pickerLayout(choices, width, touch)
  const index = Math.max(0, choices.findIndex(entry => entry.key === cursor))
  const page = Math.floor(index / pageSize)
  const pages = Math.ceil(choices.length / pageSize)
  const start = page * pageSize
  const slice = choices.slice(start, start + pageSize)
  const firstPage = Math.max(0, Math.min(pages - 3, page - 1))
  const sequential = grid && choices.every((choice, i) => choice.number !== null &&
    (!i || (choices[i - 1].number ?? Infinity) < choice.number))
  const preview = slice.find(item => item.key === hovered && !digits) ?? choices[index]
  const summary = preview && generation.get(preview.key)
  const hasActivity = slice.some(item => (generation.get(item.key)?.phase ?? 'idle') !== 'idle')
  const match = numberIndex(choices, digits)
  const count = directory
    ? t('generationCommon.canvas.scene.episodeCount', { count: choices.filter(item => item.number !== null).length })
    : choices.some(item => item.number === null)
      ? t('generationCommon.canvas.scene.canvasCount', { count: choices.length })
      : t('generationCommon.canvas.scene.sceneCount', { count: choices.length })
  const keyHint = !digits ? t('generationCommon.canvas.scene.jump') : digits + (match >= 0 ? ' ↵' : ' · ' + t('generationCommon.canvas.scene.noMatch'))

  useLayoutEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])
  useLayoutEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    gridRef.current?.querySelector<HTMLButtonElement>('[data-cursor=true]')?.focus({ preventScroll: true })
  })
  React.useEffect(() => {
    if (!digits) return
    const timeout = window.setTimeout(() => setDigits(''), 3000)
    return () => window.clearTimeout(timeout)
  }, [digits])

  function move(i: number) {
    const target = choices[Math.max(0, Math.min(i, choices.length - 1))]
    if (!target) return
    setHovered(undefined)
    setDigits('')
    if (target.key === cursor) {
      gridRef.current?.querySelector<HTMLButtonElement>('[data-cursor=true]')?.focus({ preventScroll: true })
    } else {
      wantFocus.current = true
      setCursor(target.key)
    }
  }

  function handleKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    const key = event.key
    if (key === 'Escape') {
      if (!digits && !onBack) return
      event.preventDefault()
      event.stopPropagation()
      if (digits) setDigits('')
      else onBack?.()
      return
    }
    if (grid && (/^[0-9]$/.test(key) || key === 'Backspace')) {
      event.preventDefault()
      const next = key === 'Backspace' ? digits.slice(0, -1) : (digits + key).slice(-4)
      const found = numberIndex(choices, next)
      setDigits(next)
      setHovered(undefined)
      // Hold keyboard focus on the stable container even when the old row is unmounted.
      panel.current?.focus({ preventScroll: true })
      if (found >= 0) setCursor(choices[found].key)
      return
    }
    const next: Record<string, number> = {
      Home: 0, End: choices.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1,
      ArrowUp: index - cols, ArrowDown: index + cols, PageUp: index - pageSize, PageDown: index + pageSize,
    }
    if (Object.prototype.hasOwnProperty.call(next, key)) {
      event.preventDefault()
      move(next[key])
    } else if (key === 'Enter' && (event.target === panel.current || digits)) {
      event.preventDefault()
      if (digits && match < 0) return
      const target = choices[digits ? match : index]
      if (target) onPick(target.key)
    }
  }

  return (
    <div role="dialog" tabIndex={-1} className="scene-picker" aria-label={label} ref={panel}
      onKeyDown={handleKey} data-grid={grid} onWheel={e => {
        e.stopPropagation()
        if (pages < 2 || e.ctrlKey || e.metaKey || Math.abs(e.deltaY) < 2) return
        const menu = panel.current?.parentElement
        if (menu && menu.scrollHeight > menu.clientHeight + 1) return
        const now = performance.now()
        if (now - wheelAt.current < 200) return
        wheelAt.current = now
        const p = page + Math.sign(e.deltaY)
        if (p >= 0 && p < pages) move(p * pageSize)
      }}>
      <header>
        {onBack ? <button type="button" onClick={onBack} title={t('generationCommon.canvas.scene.back')} aria-label={t('generationCommon.canvas.scene.back')}><IconArrowLeft size={16} /></button>
          : <IconMovie size={16} aria-hidden="true" />}
        <strong>{label}</strong>
        <span>{count}</span>
        <button type="button" onClick={onCreate} className="scene-picker-add" data-scene-action="create">
          <IconPlus size={15} aria-hidden="true" />{directory ? t('generationCommon.canvas.scene.newEpisode') : t('generationCommon.canvas.scene.create')}
        </button>
      </header>
      <div ref={gridRef} role="menu" aria-label={label} className="scene-picker-options"
        onPointerLeave={() => setHovered(undefined)} style={{ gridTemplateColumns: 'repeat(' + cols + ', minmax(0, 1fr))' }}>
        {slice.map((item, i) => {
          const selected = currentKey === item.key
          const value = generation.get(item.key)
          const mark = generationMark(value)
          const description = generationDescription(t, value)
          return (
            <button type="button" key={item.key} role="menuitem" data-menu-item="" data-choice={item.key}
              data-generation={mark} data-three-digits={grid && item.number !== null && item.number >= 100 || undefined}
              aria-current={selected || undefined} data-cursor={index === start + i} data-match={!!digits && match === start + i}
              title={grid ? undefined : [titleOf(item), description].filter(Boolean).join(' · ')} aria-label={item.label}
              aria-description={[item.detail, description].filter(Boolean).join(' · ') || undefined}
              tabIndex={index === start + i ? 0 : -1}
              onFocus={() => { setCursor(item.key); setHovered(undefined) }}
              onPointerEnter={() => setHovered(item.key)}
              onClick={() => onPick(item.key)}>
              {grid ? item.number === null ? <IconFolders size={16} /> : String(item.number).padStart(2, '0') : <>
                {item.canvas && <ScenePreview canvas={item.canvas} />}
                {item.canvas ? <SceneCanvasLabel scene={item.canvas} /> : <span>{titleOf(item)}</span>}
                {selected && !mark && <IconCheck size={16} aria-hidden="true" />}
              </>}
              <SceneGenerationMark phase={mark} />
            </button>
          )
        })}
      </div>
      {grid && preview && <div className="scene-picker-info" title={titleOf(preview)}>
        {preview.canvas ? <ScenePreview canvas={preview.canvas} /> : <IconMovie size={15} />}
        <strong>{preview.label}</strong><span>{preview.detail}</span>
        {(!touch || digits) && <small aria-live="polite">{keyHint}</small>}
      </div>}
      {hasActivity && summary && <SceneGenerationSummary value={summary} />}
      {pages > 1 && <footer>
        <button type="button" disabled={!page} aria-label={t('generationCommon.canvas.scene.previous')} onClick={() => move(start - pageSize)}>
          <IconChevronLeft size={16} />
        </button>
        {Array.from({ length: Math.min(pages, 3) }, (_, i) => firstPage + i).map(p => {
          const a = p * pageSize
          const b = Math.min(choices.length, a + pageSize) - 1
          return <button type="button" key={p} aria-current={page === p || undefined} onClick={() => move(a)}>
            {sequential
              ? choices[a].number + '–' + choices[b].number : (a + 1) + '–' + (b + 1)}
          </button>
        })}
        <button type="button" disabled={page >= pages - 1} aria-label={t('generationCommon.canvas.scene.next')} onClick={() => move(start + pageSize)}>
          <IconChevronRight size={16} />
        </button>
      </footer>}
    </div>
  )
}
