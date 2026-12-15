type Bounds = { x: number; y: number; width: number; height: number }

const overlaySelector = [
  'dialog[open]', '[aria-modal="true"]', '[role="dialog"]', '[role="alertdialog"]',
  '[role="menu"]', '[role="listbox"]', '[role="alert"]', '.mantine-Popover-dropdown', ':popover-open',
].join(',')

/** Native views paint above the DOM. Yield the workspace to overlapping DOPI dialogs and menus. */
export function officialBotViewBounds(host: HTMLElement): Bounds | null {
  // Electron also marks an occluded owner document hidden. The OS controls
  // window visibility, while its child view still needs valid restore bounds.
  if (host.closest('[inert], [hidden], [aria-hidden="true"]') ||
    !host.checkVisibility({ visibilityProperty: true })) return null
  const rect = host.getBoundingClientRect()
  const left = Math.max(0, rect.left)
  const top = Math.max(0, rect.top)
  const right = Math.min(window.innerWidth, rect.right)
  const bottom = Math.min(window.innerHeight, rect.bottom)
  const x = Math.ceil(left)
  const y = Math.ceil(top)
  const width = Math.floor(right) - x
  const height = Math.floor(bottom) - y
  if (width < 1 || height < 1) return null

  for (const overlay of document.querySelectorAll<HTMLElement>(overlaySelector)) {
    if (host.contains(overlay) || overlay.closest('[inert], [hidden], [aria-hidden="true"]') ||
      !overlay.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
    const box = overlay.getBoundingClientRect()
    if (box.width && box.height && box.left < right && box.right > x && box.top < bottom && box.bottom > y) return null
  }
  return { x, y, width, height }
}
