import { assetText } from './assetText'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconFolderOpen } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { uiText } from '../../../electron/i18n/uiText'
import { getDramaImagePreview, type DramaImagePreview } from './dramaImagePreview'
import { isDramaImageKey } from '../../../electron/shared/drama/managedImageKey'
import { dramaImageFileName } from './dramaImageFileName'
import type { LibraryDocument } from './librarySession'

type Menu = DramaImagePreview & { host: HTMLDialogElement; x: number; y: number }

export function useDramaImageFileMenu(doc: Document, library: LibraryDocument | null) {
  const [menu, setMenu] = React.useState<Menu | null>(null)
  const [failure, setFailure] = React.useState<Menu | null>(null)
  const element = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    // The large image viewer also listens on the window. Its shortcuts resume when the menu closes.
    const key = (event: KeyboardEvent) => {
      if (!element.current?.matches(':popover-open') || !['Escape', 'Tab', ' '].includes(event.key)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === ' ') {
        if (!event.repeat) element.current.querySelector('button')?.click()
      } else element.current.hidePopover()
    }
    const host = doc.defaultView
    host?.addEventListener('keydown', key, true)
    return () => host?.removeEventListener('keydown', key, true)
  }, [doc])
  const open = (event: React.MouseEvent, enlarged?: DramaImagePreview) => {
    if (event.defaultPrevented) return
    const target = event.target as Element
    const image = enlarged ? target.closest('.image-preview-dialog__image') && enlarged : getDramaImagePreview(target)
    const host = target.closest('dialog')
    if (!image || !host) return
    event.preventDefault()
    event.stopPropagation()
    const box = target.getBoundingClientRect()
    setFailure(null)
    setMenu({ ...image, host, x: event.clientX || box.left, y: event.clientY || box.bottom })
  }
  React.useLayoutEffect(() => {
    const popup = element.current
    if (!popup || !menu) return
    const close = (event: ToggleEvent) => {
      if (event.newState === 'closed') setMenu(active => active === menu ? null : active)
    }
    popup.addEventListener('toggle', close)
    popup.popover = 'auto'
    popup.showPopover()
    const focusTarget = popup.querySelector<HTMLButtonElement>('button:enabled') ?? popup
    focusTarget.focus({ preventScroll: true })
    return () => popup.removeEventListener('toggle', close)
  }, [menu])
  React.useLayoutEffect(() => {
    const popup = element.current
    const host = doc.defaultView
    if (!popup || !menu || !host) return
    popup.style.left = Math.max(4, Math.min(menu.x, host.innerWidth - popup.offsetWidth - 4)) + 'px'
    popup.style.top = Math.max(4, Math.min(menu.y, host.innerHeight - popup.offsetHeight - 4)) + 'px'
  }, [menu, doc, failure])
  if (!menu) return { open, menu: null }
  const file = parseOxlycLocalAssetUrl(menu.url)
  const sourceName = file && isDramaImageKey(file.relativePath) ? dramaImageFileName(library, file, menu) : undefined
  const bridge = getDesktopBridge()
  const workspace = bridge?.workspace
  const reason = !file ? uiText('thisFileHasNotBeenSavedLocally') : !workspace?.revealFile ? assetText('请在桌面端浏览源文件') : ''
  const reveal = async () => {
    if (!file || !workspace?.revealFile) return
    try {
      let relativePath = file.relativePath
      if (sourceName) {
        if (!bridge?.dramaAssets?.prepareNamedImage) throw new Error(assetText('资产图片命名不可用'))
        relativePath = await bridge.dramaAssets.prepareNamedImage(file.projectId, relativePath, sourceName)
      }
      if ((await workspace.revealFile({ ...file, relativePath })).ok) { setMenu(active => active === menu ? null : active); return }
    } catch { /* A removed or moved file is reported in the active menu. */ }
    setFailure(menu)
  }
  return { open, menu: createPortal(<div ref={element} tabIndex={-1} role="menu" aria-label={menu.label}
    className="drama-image-file-menu" onPointerDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}>
    <button type="button" role="menuitem" title={sourceName || file?.relativePath} disabled={!!reason} onClick={() => void reveal()}>
      <IconFolderOpen size={16} aria-hidden="true" />{assetText('浏览源文件')}
    </button>
    {reason && <small>{reason}</small>}
    {failure === menu && <small role="alert">{uiText('couldNotOpenTheFileLocationCheckThat')}</small>}
  </div>, menu.host) }
}
