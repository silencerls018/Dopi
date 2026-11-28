import React from 'react'
import { createPortal } from 'react-dom'
import { IconTrash, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import type { CrewActivityEvent } from './crewActivityModel'
import { HermesBoardDialog } from '../kanban/HermesBoardDialog'

type Tab = 'a2a' | 'kanban'

function eventTime(value: number): number {
  return value < 1_000_000_000_000 ? value * 1000 : value
}

function formatTime(value: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(eventTime(value)))
}

export function CrewActivityInspector({ events, storageKey, projectId }: { events: readonly CrewActivityEvent[]; storageKey: string; projectId?: string | null }): JSX.Element {
  const { i18n, t } = useTranslation()
  const [tab, setTab] = React.useState<Tab | null>(null)
  const closePanel = React.useCallback(() => setTab(null), [])
  const railRef = React.useRef<HTMLDivElement>(null)
  const [railStyle, setRailStyle] = React.useState<React.CSSProperties>({ visibility: 'hidden' })
  const [panelStyle, setPanelStyle] = React.useState<React.CSSProperties>({})
  const [clearedAt, setClearedAt] = React.useState<Record<Tab, number>>(() => {
    try {
      const value = JSON.parse(window.localStorage.getItem(storageKey) || '{}')
      return { a2a: Number(value.a2a || 0), kanban: Number(value.kanban || 0) }
    } catch {
      return { a2a: 0, kanban: 0 }
    }
  })
  React.useEffect(() => {
    setTab(null)
    try {
      const value = JSON.parse(window.localStorage.getItem(storageKey) || '{}')
      setClearedAt({ a2a: Number(value.a2a || 0), kanban: Number(value.kanban || 0) })
    } catch {
      setClearedAt({ a2a: 0, kanban: 0 })
    }
  }, [storageKey])

  React.useLayoutEffect(() => {
    const place = () => {
      const rect = railRef.current?.getBoundingClientRect()
      if (!rect) return
      setRailStyle({
        position: 'fixed',
        left: rect.left,
        top: Math.min(window.innerHeight - 16, rect.bottom - 24),
        transform: 'translate(-100%, -100%)',
      })
      if (!tab) return
      const gap = 10
      const margin = 12
      const width = Math.min(360, window.innerWidth - margin * 2)
      const leftSpace = rect.left
      const left = leftSpace >= width + gap
        ? rect.left - width - gap
        : Math.min(window.innerWidth - width - margin, rect.right + gap)
      setPanelStyle({
        position: 'fixed',
        left,
        top: Math.max(margin, rect.top + 12),
        width,
        maxHeight: Math.max(220, window.innerHeight - Math.max(margin, rect.top + 12) - margin),
      })
    }
    place()
    const frame = window.requestAnimationFrame(place)
    const settle = window.setTimeout(place, 280)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    if (railRef.current) observer?.observe(railRef.current)
    window.addEventListener('resize', place)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(settle)
      observer?.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [tab])

  const kindFor = (event: CrewActivityEvent): Tab => event.kind.startsWith('a2a-') ? 'a2a' : 'kanban'
  const visible = (selected: Tab) => events
    .filter((event) => kindFor(event) === selected && eventTime(event.at) > clearedAt[selected])
    .sort((a, b) => b.at - a.at)
  const clear = (selected: Tab) => {
    const next = { ...clearedAt, [selected]: Date.now() }
    setClearedAt(next)
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* unavailable */ }
  }

  return <>
    <div ref={railRef} className="pointer-events-none absolute inset-y-0 left-0 w-px" aria-hidden="true" />
    {createPortal(
      <div style={railStyle} className="pointer-events-auto z-[101] flex flex-col gap-1">
        {(['a2a', 'kanban'] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab((current) => current === item ? null : item)}
            className={cn(
              'rounded-l-md border border-r-0 border-oxlyc-line bg-oxlyc-paper px-1.5 py-2',
              'text-micro font-semibold tracking-wide text-oxlyc-ink-60 shadow-sm hover:text-oxlyc-ink',
              tab === item && 'bg-oxlyc-ink text-oxlyc-paper',
            )}
            aria-label={t('crewInspector.viewRecords', { name: t(`crewInspector.tab.${item}`) })}
          >
            {t(`crewInspector.tab.${item}`)}
          </button>
        ))}
      </div>,
      document.body,
    )}
    {tab === 'kanban' ? <HermesBoardDialog key={projectId} projectId={projectId} onClose={closePanel} /> : null}
    {tab === 'a2a' ? createPortal(
        <section style={panelStyle} className="pointer-events-auto z-[100] flex min-h-[220px] flex-col overflow-hidden rounded-xl border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg">
          <header className="flex h-10 shrink-0 items-center justify-between border-b border-oxlyc-line-soft px-3">
            <strong className="text-caption text-oxlyc-ink">
              {t('crewInspector.records', { name: t(`crewInspector.tab.${tab}`) })}
            </strong>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => clear(tab)} className="inline-flex items-center gap-1 rounded px-2 py-1 text-micro text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
                <IconTrash size={12} />{t('crewInspector.clearView')}
              </button>
              <button type="button" onClick={() => setTab(null)} className="grid size-6 place-items-center rounded text-oxlyc-ink-60 hover:bg-oxlyc-ink-05" aria-label={t('crewInspector.close')}><IconX size={13} /></button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {visible(tab).length ? visible(tab).map((event) => (
              <article key={event.id} className="mb-2 rounded-lg bg-oxlyc-ink-05 p-2.5 text-micro leading-5 text-oxlyc-ink">
                <div className="flex items-start justify-between gap-2">
                  <strong>{event.title}</strong><time className="shrink-0 font-mono text-oxlyc-ink-40">{formatTime(event.at, i18n.resolvedLanguage || 'zh-CN')}</time>
                </div>
                <div className="text-oxlyc-ink-60">{event.fromRoleId} → {event.toRoleId} · {event.status}</div>
                <div className="mt-1 whitespace-pre-wrap break-words">{event.content}</div>
              </article>
            )) : <div className="grid h-full place-items-center text-caption text-oxlyc-ink-40">{t('crewInspector.empty')}</div>}
          </div>
        </section>,
        document.body,
      ) : null}
  </>
}
