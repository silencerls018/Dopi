import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconCut, IconEdit, IconEye, IconFolderOpen, IconTrash } from '@tabler/icons-react'
import type { AssetRef } from '../../../assets/assetTypes'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { toast } from '../../../../ui/toast'
import { orbAssetLocalFile } from './orbAssetActions'
import { JoinAudioMenuItem } from '../../../assets/JoinAudioMenuItem'
import { AudioClassificationMenu } from '../../../assets/AudioClassificationMenu'
import { canvasTheme } from '../canvasThemePreference'

export type OrbAssetMenuState = { asset: AssetRef; x: number; y: number }
export function OrbAssetMenu({ menu, onClose, onPreview, onEdit, onDelete, onRename, onTrimAudio, joinClips, projectId, onJoined }: {
  joinClips: AssetRef[]; projectId: string; onJoined: () => void
  menu: OrbAssetMenuState; onClose: () => void; onPreview: (asset: AssetRef) => void; onEdit: (asset: AssetRef) => void
  onDelete?: (asset: AssetRef) => void
  onRename?: (asset: AssetRef) => void
  onTrimAudio?: (asset: AssetRef) => void
}): JSX.Element {
  const { t } = useTranslation()
  const theme = canvasTheme.useValue()
  const ref = React.useRef<HTMLDivElement>(null)
  const target = orbAssetLocalFile(menu.asset)
  const canReveal = Boolean(target && getDesktopBridge()?.workspace?.revealFile)
  React.useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) onClose() }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('blur', onClose)
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('blur', onClose) }
  }, [onClose])
  const reveal = async () => {
    onClose()
    try {
      if (!target || !(await getDesktopBridge()?.workspace.revealFile(target))?.ok) throw new Error('unavailable')
    } catch { toast(uiText('couldNotOpenTheFileLocationCheckThat'), 'error') }
  }
  return createPortal(<div ref={ref} className="orb-asset-menu" role="menu" aria-label={menu.asset.name}
    data-canvas-theme={menu.asset.kind === 'audio' ? undefined : theme}
    style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 296)), top: Math.max(8, Math.min(menu.y, window.innerHeight - (menu.asset.kind === 'audio' ? 400 : 260) - (onDelete ? 36 : 0))) }}
    onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
    onKeyDown={(event) => {
      event.stopPropagation()
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose() }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }
    }}>
    <div className="orb-asset-menu-name" title={menu.asset.name}>{menu.asset.name}</div>
    <button type="button" role="menuitem" onClick={() => { onClose(); onPreview(menu.asset) }}><IconEye size={16} />{uiText('preview2')}</button>
    {menu.asset.kind === 'audio' && onRename && <button type="button" role="menuitem" onClick={() => { onClose(); onRename(menu.asset) }}><IconEdit size={16} />{t('assetLibrary.renameAudio')}</button>}
    <JoinAudioMenuItem clips={joinClips} projectId={projectId} onClose={onClose} onSaved={onJoined} />
    <AudioClassificationMenu asset={menu.asset} onClose={onClose} />
    {menu.asset.kind === 'audio' && onTrimAudio && <button type="button" role="menuitem" onClick={() => { onClose(); onTrimAudio(menu.asset) }}><IconCut size={16} />{t('assetLibrary.trim.title')}</button>}
    {menu.asset.kind === 'image' && <button type="button" role="menuitem" title={uiText('editOnTheMainCanvasHistoricalImagesWill2')}
      onClick={() => { onClose(); onEdit(menu.asset) }}><IconEdit size={16} />{uiText('editImage2')}</button>}
    <button type="button" role="menuitem" disabled={!canReveal} onClick={() => void reveal()}><IconFolderOpen size={16} />{uiText('showInFileManager')}</button>
    {onDelete && <button type="button" role="menuitem" data-danger="true" onClick={() => { onClose(); onDelete(menu.asset) }}><IconTrash size={16} />{t('assetLibrary.delete')}</button>}
    <div className="orb-asset-menu-path">{target ? <>{uiText('projectRelativePath')}<span title={target.relativePath}>{target.relativePath}</span></> : uiText('thisFileHasNotBeenSavedLocally')}</div>
  </div>, document.body)
}
