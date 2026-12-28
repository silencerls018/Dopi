import React from 'react'
import { IconDots } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
import type { useCanvasNavigationDock } from './useCanvasNavigationDock'

type Props = {
  dock: ReturnType<typeof useCanvasNavigationDock>
  fit: React.ReactNode
  reset: React.ReactNode
  zoom: React.ReactNode
  tidy: React.ReactNode
  side: React.ReactNode
  children: React.ReactNode
}

export function CanvasNavigationTools({ dock, fit, reset, zoom, tidy, side, children }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const { toolsRef, compact, tiny, groupSide, orb } = dock
  const [open, setOpen] = React.useState(false)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const openByKeyboard = React.useRef(false)
  const panelId = React.useId()
  const label = t('generationCommon.navigation.moreTools')

  React.useLayoutEffect(() => {
    if (!compact || orb) setOpen(false)
  }, [compact, orb])
  React.useEffect(() => {
    const tools = toolsRef.current
    const panel = panelRef.current
    if (!open || !tools || !panel) return
    if (openByKeyboard.current) {
      panel.querySelector<HTMLElement>('button:not(:disabled, [aria-disabled=true]), input')?.focus({ preventScroll: true })
    }
    const dismiss = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element) || tools.contains(target)) return
      // Settings dialogs and appearance controls are rendered in portals.
      if (target.closest('[data-canvas-appearance], [role=dialog], [role=listbox]')) return
      setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !tools.contains(event.target as Node)) return
      if (panel.querySelector('[aria-expanded=true], [role=menu], [role=dialog]')) return
      event.preventDefault()
      setOpen(false)
      tools.querySelector<HTMLButtonElement>('[data-canvas-more-tools]')?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open, toolsRef])

  return (
    <div className="canvas-navigation-tools" ref={toolsRef}>
      {!tiny && fit}
      {!groupSide && reset}
      {!tiny && zoom}
      {!groupSide && tidy}
      {compact && (
        <CanvasNavigationTooltipButton
          data-canvas-more-tools="true"
          label={label}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={event => {
            openByKeyboard.current = event.detail === 0
            setOpen(value => !value)
          }}
        >
          <IconDots size={17} stroke={1.8} aria-hidden="true" />
        </CanvasNavigationTooltipButton>
      )}
      <div
        ref={panelRef}
        id={panelId}
        role={compact ? 'group' : undefined}
        aria-label={compact ? label : undefined}
        className={compact ? 'canvas-navigation-tools__panel' : 'contents'}
        hidden={compact && !open}
      >
        {tiny && fit}
        {groupSide && reset}
        {tiny && zoom}
        {groupSide && tidy}
        {children}
        {groupSide && side}
      </div>
    </div>
  )
}
