import React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { cn } from '../../../utils/cn'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { getQuickAddGenerationNodePlugins } from '../nodes/renderRegistry'
import { DotMatrixIcon, type DotMatrixIconName } from '../../../ui/app-shell/DotMatrixIcon'
import { CANVAS_TOOLBAR_NODE_GROUPS, canvasToolbarNodeKinds } from './canvasToolbarModel'
import './canvasNodeMenu.css'

const QUICK_ADD_NODE_ITEMS = getQuickAddGenerationNodePlugins()
const MENU_ICONS: Partial<Record<GenerationNodeKind, DotMatrixIconName>> = {
  text: 'tasks', image: 'media-image', video: 'preview', audio: 'media-audio',
  model3d: 'model3d', whiteboard: 'creation', panorama: 'panorama', cthink: 'generation', comfyui: 'workflow',
}

// Agent/storyboard-only node types stay outside the manual creation menu.
const PRIMARY_ADD_ITEMS = canvasToolbarNodeKinds()
  .map((kind) => QUICK_ADD_NODE_ITEMS.find((item) => item.kind === kind))
  .filter((item): item is (typeof QUICK_ADD_NODE_ITEMS)[number] => Boolean(item))

function nodeKindLabel(kind: GenerationNodeKind, t: TFunction): string {
  if (kind === 'cthink') return t('runtime.nodeRegistry.cthink.menu')
  if (kind === 'comfyui') return t('runtime.nodeRegistry.comfyui.menu')
  if (kind === 'image') return t('generationCommon.canvas.newImage')
  if (kind === 'audio') return t('generationCommon.canvas.newAudio')
  return t(`canvas.nodeKinds.${kind}`, { defaultValue: kind })
}

type MenuAction = { label: string; icon: React.ReactNode; onSelect: () => void; shortcut?: React.ReactNode }
type NodeAddMenuProps = {
  className?: string
  style?: React.CSSProperties
  kinds?: GenerationNodeKind[]
  onAddNode: (kind: GenerationNodeKind) => void
  onUpload?: () => void
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>
  bottomAction?: MenuAction
  topAction?: MenuAction
  topActions?: MenuAction[]
}

function MenuButton({ label, icon, onSelect, nodeKind, ariaLabel, shortcut }: MenuAction & { nodeKind?: GenerationNodeKind; ariaLabel?: string }) {
  return (
    <button type="button" role="menuitem" className="canvas-node-menu__item"
      data-node-kind={nodeKind} aria-label={ariaLabel || label}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (event.button === 0 || event.button === 2) onSelect()
      }}
      onClick={(event) => {
        event.stopPropagation()
        // Mouse selection commits on pointer-up before canvas cleanup; click is keyboard-only.
        if (event.detail === 0) onSelect()
      }}>
      <span className="canvas-node-menu__icon" aria-hidden="true">{icon}</span>
      <span className="canvas-node-menu__label">{label}</span>
      {shortcut}
    </button>
  )
}

function MenuSeparator() {
  return <div role="separator" className="canvas-node-menu__separator" />
}

export function NodeAddMenu({
  className, style, kinds, onAddNode, onUpload, onContextMenu, onPointerDown,
  topAction, topActions, bottomAction,
}: NodeAddMenuProps): JSX.Element {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const items = React.useMemo(() => {
    if (!kinds) return PRIMARY_ADD_ITEMS
    const byKind = new Map(PRIMARY_ADD_ITEMS.map((item) => [item.kind, item]))
    return kinds.flatMap((kind) => {
      const item = byKind.get(kind)
      return item ? [item] : []
    })
  }, [kinds])
  const actions = topActions || (topAction ? [topAction] : [])
  const left = typeof style?.left === 'number' ? style.left : 0
  const top = typeof style?.top === 'number' ? style.top : 0

  React.useLayoutEffect(() => {
    const menu = menuRef.current
    const container = menu?.offsetParent
    if (!menu || !(container instanceof HTMLElement)) return
    const place = () => {
      const gap = 8
      menu.style.maxHeight = `${Math.max(0, container.clientHeight - gap * 2)}px`
      menu.style.left = `${Math.max(gap, Math.min(left, container.clientWidth - menu.offsetWidth - gap))}px`
      menu.style.top = `${Math.max(gap, Math.min(top, container.clientHeight - menu.offsetHeight - gap))}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(container)
    observer.observe(menu)
    return () => observer.disconnect()
  }, [left, top, items.length, actions.length, onUpload, bottomAction])

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : event.key === 'ArrowDown' ? (current + 1) % buttons.length
        : (current <= 0 ? buttons.length : current) - 1
    buttons[index]?.focus()
  }

  return (
    <div ref={menuRef} className={cn('generation-canvas-v2-toolbar__node-menu', 'canvas-node-menu', className)}
      role="menu" aria-label={t('canvas.addNodeMenu')} style={style} data-canvas-pointer-lock="true"
      onContextMenu={onContextMenu} onPointerDown={onPointerDown}
      onPointerUp={(event) => event.stopPropagation()} onKeyDown={handleKeyDown}>
      {actions.map((action) => <MenuButton key={action.label} {...action} />)}
      {actions.length > 0 && (onUpload || items.length > 0) ? <MenuSeparator /> : null}
      {onUpload ? <>
        <MenuButton label={t('generationCommon.canvas.upload')} icon={<DotMatrixIcon name="upload" />} onSelect={onUpload} />
        {items.length > 0 ? <MenuSeparator /> : null}
      </> : null}
      {items.map((item, index) => {
        const Icon = item.icon
        const dotIcon = MENU_ICONS[item.kind]
        const label = nodeKindLabel(item.kind, t)
        return <React.Fragment key={item.kind}>
          {index > 0 && CANVAS_TOOLBAR_NODE_GROUPS.some((group) => group[0] === item.kind) ? <MenuSeparator /> : null}
          <MenuButton label={label} nodeKind={item.kind} icon={dotIcon ? <DotMatrixIcon name={dotIcon} /> : <Icon size={20} />}
            ariaLabel={t('canvas.addNode', { type: t(`canvas.nodeKinds.${item.kind}`, { defaultValue: label }) })}
            onSelect={() => onAddNode(item.kind)} />
        </React.Fragment>
      })}
      {bottomAction ? <><MenuSeparator /><MenuButton {...bottomAction} /></> : null}
    </div>
  )
}
