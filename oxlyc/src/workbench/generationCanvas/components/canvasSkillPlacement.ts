/**
 * A pet chat can be shorter than the menu itself. Use the browser's top layer
 * to escape its scroll clip while retaining form ownership, focus and theme.
 * Docked assistants have their own space constraints and use normal CSS.
 */
export function placeCanvasSkillMenu(menu: HTMLDivElement | null) {
  const chat = menu?.closest<HTMLElement>('[data-pet-chat]')
  const anchor = menu?.closest<HTMLElement>('.canvas-assistant__composer-surface')
  if (!menu || !chat || !anchor) return
  const gap = 8
  const minHeight = 204
  const maxHeight = 352
  const viewportMargin = gap * 2
  const position = () => {
    const box = anchor.getBoundingClientRect()
    const width = Math.min(box.width, 420, window.innerWidth - viewportMargin)
    // Keep the task scope readable. A short, empty chat has only its title
    // above that line, so let the menu clear the title too when there is room.
    const scope = chat.querySelector('.canvas-assistant__scope')?.getBoundingClientRect()
    const panel = chat.getBoundingClientRect()
    const scopeTop = scope?.top ?? box.top
    const clearTitle = scopeTop - panel.top <= 64 && panel.top >= minHeight + viewportMargin
    const start = clearTitle ? panel.top : scopeTop
    const above = start - viewportMargin
    const below = window.innerHeight - box.bottom - viewportMargin
    const up = above >= maxHeight || above >= below
    // In a very short viewport allow the menu to overlap the draft before
    // sacrificing the search field, first result or import actions.
    const available = Math.min(window.innerHeight - viewportMargin, Math.max(minHeight, up ? above : below))
    const edge = Math.min(up ? window.innerHeight - start + gap : box.bottom + gap, window.innerHeight - available - gap)
    Object.assign(menu.style, {
      width: width + 'px',
      left: Math.max(gap, Math.min(box.left, window.innerWidth - width - gap)) + 'px',
      top: up ? 'auto' : edge + 'px',
      bottom: up ? edge + 'px' : 'auto',
      maxHeight: Math.min(maxHeight, available) + 'px',
    })
  }
  menu.popover = 'manual'
  position()
  menu.showPopover()
  const observer = new ResizeObserver(position)
  observer.observe(anchor)
  observer.observe(chat)
  window.addEventListener('resize', position)
  const surface = chat.querySelector('.pet-dialog__surface')
  surface?.addEventListener('scroll', position)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', position)
    surface?.removeEventListener('scroll', position)
    if (menu.matches(':popover-open')) menu.hidePopover()
  }
}
