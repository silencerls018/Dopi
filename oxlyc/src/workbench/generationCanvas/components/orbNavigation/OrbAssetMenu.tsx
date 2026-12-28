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
import { CloneVoiceMenuItem } from '../../../assets/AudioAssetActions'
import { AudioModelActions } from '../../../assets/AudioModelActions'
import { canvasTheme } from '../canvasThemePreference'

export type OrbAssetMenuState = { asset: AssetRef; x: number; y: number }
export function OrbAssetMenu({ menu, onClose, onPreview, onEdit, onDelete, deleteCount = 1, onRename, onTrimAudio, onClone, onModelDraft, joinClips, projectId, onJoined }: {
  joinClips: AssetRef[]; projectId: string; onJoined: () => void
  menu: OrbAssetMenuState; onClose: () => void; onPreview: (asset: AssetRef) => void; onEdit: (asset: AssetRef) => void
  onDelete?: (asset: AssetRef) => void
  deleteCount?: number
  onRename?: (asset: AssetRef) => void
  onTrimAudio?: (asset: AssetRef) => void
  onClone: (asset: AssetRef) => void
  onModelDraft?: (nodeId: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const theme = canvasTheme.useValue()
  const ref = React.useRef<HTMLDivElement>(null)
  const target = orbAssetLocalFile(menu.asset)
  const canReveal = Boolean(target && getDesktopBridge()?.workspace?.revealFile)
  React.useLayoutEffect(() => {
    const root = ref.current!
    const position = () => {
      root.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - root.offsetWidth - 8)) + 'px'
      root.style.top = Math.max(8, Math.min(menu.y, window.innerHeight - root.offsetHeight - 8)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(root)
    window.addEventListener('resize', position)
    return () => { observer.disconnect(); window.removeEventListener('resize', position) }
  }, [menu])
  React.useEffect(() => {
    const opener = document.activeElement
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.audio-waveform-actions[aria-expanded=true]')) return
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', onClose)
      if (opener instanceof HTMLElement && opener.matches('.audio-waveform-actions') && document.activeElement === document.body) opener.focus({ preventScroll: true })
    }
  }, [menu, onClose])
  const reveal = async () => {
    onClose()
    try {
      if (!target || !(await getDesktopBridge()?.workspace.revealFile(target))?.ok) throw new Error('unavailable')
    } catch { toast(uiText('couldNotOpenTheFileLocationCheckThat'), 'error') }
  }
  return createPortal(<div ref={ref} className="orb-asset-menu" role="menu" aria-label={menu.asset.name}
    data-canvas-theme={menu.asset.kind === 'audio' ? undefined : theme}
    data-canvas-wheel-lock="true"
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
    {menu.asset.kind === 'audio' ? <>
      <CloneVoiceMenuItem onClick={() => { onClose(); onClone(menu.asset) }} />
      {onModelDraft && <AudioModelActions asset={menu.asset} onCreated={onModelDraft} />}
    </> : <button type="button" role="menuitem" onClick={() => { onClose(); onPreview(menu.asset) }}><IconEye size={16} />{uiText('preview2')}</button>}
    {menu.asset.kind === 'audio' && onRename && <button type="button" role="menuitem" onClick={() => { onClose(); onRename(menu.asset) }}><IconEdit size={16} />{t('assetLibrary.renameAudio')}</button>}
    <JoinAudioMenuItem clips={joinClips} projectId={projectId} onClose={onClose} onSaved={onJoined} />
    {menu.asset.kind === 'audio' && onTrimAudio && <button type="button" role="menuitem" onClick={() => { onClose(); onTrimAudio(menu.asset) }}><IconCut size={16} />{t('assetLibrary.trim.title')}</button>}
    <AudioClassificationMenu asset={menu.asset} onClose={onClose} />
    {menu.asset.kind === 'image' && <button type="button" role="menuitem" title={uiText('editOnTheMainCanvasHistoricalImagesWill2')}
      onClick={() => { onClose(); onEdit(menu.asset) }}><IconEdit size={16} />{uiText('editImage2')}</button>}
    <button type="button" role="menuitem" disabled={!canReveal} onClick={() => void reveal()}><IconFolderOpen size={16} />{uiText('showInFileManager')}</button>
    {onDelete && <button type="button" role="menuitem" data-danger="true" onClick={() => { onClose(); onDelete(menu.asset) }}>
      <IconTrash size={16} />{deleteCount > 1 ? t('assetLibrary.deleteSelection', { count: deleteCount }) : t('assetLibrary.delete')}
    </button>}
    <div className="orb-asset-menu-path">{target ? <>{uiText('projectRelativePath')}<span title={target.relativePath}>{target.relativePath}</span></> : uiText('thisFileHasNotBeenSavedLocally')}</div>
  </div>, document.body)
}
