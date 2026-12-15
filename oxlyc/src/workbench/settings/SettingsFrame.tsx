import React from 'react'
import { FocusTrap } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { IconDeviceFloppy, IconSettings, IconX } from '@tabler/icons-react'
import './settingsFrame.css'

type Tab = { id: string; icon: React.ElementType; labelKey: string }
type Props = { tabs: Tab[]; tab: string; onTabChange: (id: string) => void; onClose: () => void; children: React.ReactNode }
const GROUPS = [
  { key: 'workspace', ids: ['file', 'general'] },
  { key: 'creation', ids: ['ai', 'presets', 'roles', 'music'] },
  { key: 'application', ids: ['runtime', 'about'] },
]

export function SettingsFrame({ tabs, tab, onTabChange, onClose, children }: Props): JSX.Element {
  const { t, i18n } = useTranslation()
  const id = React.useId()
  const navRef = React.useRef<HTMLElement>(null)
  const [vertical, setVertical] = React.useState(true)
  const previousFocus = React.useRef(document.activeElement)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const ordered = GROUPS.flatMap(group => group.ids).map(key => tabs.find(item => item.id === key)!).filter(Boolean)
  const current = tabs.find(item => item.id === tab)!
  React.useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }) }, [tab])
  React.useEffect(() => {
    const nav = navRef.current
    const selected = nav?.querySelector<HTMLButtonElement>(`[data-settings-tab="${tab}"]`)
    if (!nav || !selected) return
    if (nav.contains(document.activeElement)) selected.focus()
    // Zoom, translation and window resizing can move the active tab off screen.
    const resize = new ResizeObserver(() => {
      setVertical(getComputedStyle(nav).flexDirection === 'column')
      selected.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    resize.observe(nav)
    return () => resize.disconnect()
  }, [tab, i18n.language])
  React.useEffect(() => {
    const previous = previousFocus.current
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus() }
  }, [])
  const navigate = (event: React.KeyboardEvent): void => {
    const index = ordered.findIndex(item => item.id === tab)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? ordered.length - 1
      : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (index + 1) % ordered.length
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (index + ordered.length - 1) % ordered.length : -1
    if (next < 0) return
    event.preventDefault()
    onTabChange(ordered[next].id)
    navRef.current?.querySelector<HTMLButtonElement>(`[data-settings-tab="${ordered[next].id}"]`)?.focus()
  }
  return <FocusTrap><div className="settings-frame workbench-shell flex h-[min(840px,calc(100dvh-32px))] w-[min(1120px,calc(100vw-32px))] max-w-full flex-col overflow-hidden rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-studio-bg font-oxlyc-sans shadow-oxlyc-lg sm:flex-row"
    style={{ '--oxlyc-paper': 'var(--oxlyc-studio-surface)', '--oxlyc-bg': 'var(--oxlyc-studio-bg)', '--oxlyc-accent': 'var(--oxlyc-studio-accent)' } as React.CSSProperties}>
    <aside className="settings-frame__index flex shrink-0 flex-col border-b border-oxlyc-line p-3 sm:w-52 sm:border-b-0 sm:border-r sm:p-4">
      <div className="settings-frame__identity flex shrink-0 items-center gap-3 px-2">
        <span className="settings-frame__symbol grid size-9 place-items-center rounded-oxlyc"><IconSettings size={21} stroke={1.65} aria-hidden="true" /></span>
        <div><div className="text-title font-semibold text-oxlyc-ink">{t('settings.title')}</div><div className="mt-0.5 text-caption text-oxlyc-ink-60">{t('settings.design.workspace')}</div></div>
      </div>
      <nav ref={navRef} role="tablist" aria-label={t('settings.title')} aria-orientation={vertical ? 'vertical' : 'horizontal'} onKeyDown={navigate} className="flex gap-1 overflow-x-auto sm:min-h-0 sm:flex-1 sm:flex-col sm:gap-5 sm:overflow-x-hidden sm:overflow-y-auto">
        {GROUPS.map(group => <div key={group.key} className="flex shrink-0 gap-1 sm:flex-col">
          <div className="hidden px-3 pb-1 text-caption font-medium text-oxlyc-ink-60 sm:block">{t(`settings.design.group.${group.key}`)}</div>
          {group.ids.map(key => {
            const item = tabs.find(entry => entry.id === key)
            if (!item) return null
            const Icon = item.icon
            return <button key={key} id={`${id}-${key}-tab`} data-settings-tab={key} type="button" role="tab" aria-selected={tab === key} aria-controls={`${id}-${key}-panel`} tabIndex={tab === key ? 0 : -1} data-autofocus={tab === key || undefined}
              onClick={() => onTabChange(key)} className="flex items-center gap-3 px-3 py-2.5 text-left text-body-sm">
              <Icon size={18} stroke={1.7} aria-hidden="true" />{t(item.labelKey)}
            </button>
          })}
        </div>)}
      </nav>
      {(tab === 'file' || tab === 'general') && (
        <div className="settings-frame__save-note mt-auto hidden shrink-0 items-center gap-2 px-3 text-caption text-oxlyc-ink-60 sm:flex">
          <IconDeviceFloppy size={16} stroke={1.6} aria-hidden="true" />{t('settings.design.saved')}
        </div>
      )}
    </aside>
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="settings-frame__header flex shrink-0 items-start justify-between gap-4 border-b border-oxlyc-line px-5 py-5 sm:px-8 sm:py-6">
        <div className="min-w-0"><h1 className="font-semibold text-oxlyc-ink">{t(current.labelKey)}</h1><p className="mt-1 text-body-sm leading-relaxed text-oxlyc-ink-60">{t(`settings.design.description.${tab}`)}</p></div>
        <button type="button" onClick={onClose} aria-label={t('settings.close')} className="grid size-9 shrink-0 place-items-center rounded-oxlyc-sm"><IconX size={18} stroke={1.7} aria-hidden="true" /></button>
      </header>
      <div ref={scrollRef} id={`${id}-${tab}-panel`} role="tabpanel" data-settings-panel={tab} aria-labelledby={`${id}-${tab}-tab`} className="settings-frame__panel min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8 sm:py-6">
        <React.Suspense fallback={<div role="status" className="py-8 text-caption text-oxlyc-ink-60">{t('onboardingProviders.drawer.loading')}</div>}>{children}</React.Suspense>
      </div>
    </section>
  </div></FocusTrap>
}
