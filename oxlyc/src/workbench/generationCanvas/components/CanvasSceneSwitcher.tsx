import React from 'react'
import { Menu } from '@mantine/core'
import { IconCheck, IconChevronDown, IconPlus } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { promptDialog } from '../../../design'
import { cn } from '../../../utils/cn'
import { createProjectCanvas, renameProjectCanvas, switchProjectCanvas, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { getDesktopBridge } from '../../../desktop/bridge'
import './canvasSceneSwitcher.css'
import { canvasTheme } from './canvasThemePreference'
import { DramaAssetsEntry } from '../../dramaAssets/DramaAssetsEntry'
import { SceneBlockingEntry } from '../../dramaAssets/SceneBlockingEntry'

export function CanvasSceneSwitcher(): JSX.Element {
  const theme = canvasTheme.useValue()
  const root = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const element = root.current, parent = element?.parentElement
    if (!element || !parent) return
    const resize = () => {
      element.dataset.compact = String(parent.clientWidth < 760)
      parent.style.setProperty('--canvas-scene-controls-width', `${element.getBoundingClientRect().width}px`)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(parent)
    observer.observe(element)
    return () => { observer.disconnect(); parent.style.removeProperty('--canvas-scene-controls-width') }
  }, [])
  const { t } = useTranslation()
  const activeCanvasId = useProjectCanvasStore((state) => state.activeCanvasId)
  const canvases = useProjectCanvasStore((state) => state.canvases)
  const active = canvases.find((entry) => entry.id === activeCanvasId)
  const projectId = useProjectCanvasStore((state) => state.projectId)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const sceneButton = React.useRef<HTMLButtonElement>(null)
  const list = React.useRef<HTMLDivElement | null>(null)
  const focusOnOpen = React.useRef(false)
  const sceneName = active?.name || '1-1'
  const switchLabel = t('generationCommon.canvas.scene.switchScene')
  const focusCurrentScene = () => list.current?.querySelector<HTMLButtonElement>('[aria-current="true"], [data-menu-item]:only-child')?.focus()

  React.useEffect(() => {
    if (!menuOpen) return
    // A hover-opened menu leaves keyboard focus where the user was working.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      if (list.current?.contains(document.activeElement)) sceneButton.current?.focus({ preventScroll: true })
      setMenuOpen(false)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [menuOpen])

  React.useEffect(() => {
    if (!projectId || !active?.name) return
    void getDesktopBridge()?.workspace.activateSceneFolder?.({ projectId, name: active.name })
      .then((folder) => {
        if (folder.name !== active.name) renameProjectCanvas(active.id, folder.name)
      })
      .catch(() => {})
  }, [active?.id, active?.name, projectId])

  const handleCreate = React.useCallback(() => {
    const fallback = `1-${canvases.length + 1}`
    void promptDialog({
      title: t('generationCommon.canvas.scene.createTitle'),
      message: t('generationCommon.canvas.scene.createMessage'),
      initialValue: fallback,
      placeholder: fallback,
      confirmLabel: t('generationCommon.canvas.scene.createConfirm'),
    }).then((name) => {
      if (name === null) return
      const created = createProjectCanvas(name || fallback)
      if (projectId) void getDesktopBridge()?.workspace.activateSceneFolder?.({ projectId, name: created.name })
        .then((folder) => {
          if (folder.name !== created.name) renameProjectCanvas(created.id, folder.name)
        })
        .catch(() => {})
    })
  }, [canvases.length, projectId, t])

  return (
    <div ref={root} className="canvas-scene-switcher" data-canvas-pointer-lock="true"
      onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <Menu trigger="click-hover" opened={menuOpen} onChange={setMenuOpen} trapFocus={false}
        openDelay={0} closeDelay={180} position="bottom-start" offset={4} width={220}
        withinPortal transitionProps={{ duration: 0 }} withInitialFocusPlaceholder={false}>
        <Menu.Target>
          <button type="button" ref={sceneButton} className="canvas-scene-switcher__trigger"
            aria-label={switchLabel + ' · ' + sceneName} title={sceneName}
            disabled={!canvases.length}
            onKeyDown={event => {
              if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) return
              event.preventDefault()
              event.stopPropagation()
              if (menuOpen) focusCurrentScene()
              else { focusOnOpen.current = true; setMenuOpen(true) }
            }}>
            <span className="canvas-scene-switcher__name">{sceneName}</span>
            <IconChevronDown size={13} aria-hidden="true" />
          </button>
        </Menu.Target>
        <Menu.Dropdown aria-label={switchLabel} className="canvas-scene-menu" data-canvas-theme={theme} data-canvas-pointer-lock="true"
          ref={element => {
            list.current = element
            if (!element) return
            if (focusOnOpen.current) { focusOnOpen.current = false; focusCurrentScene() }
          }}
          onWheel={event => event.stopPropagation()}
          onKeyDown={event => {
            event.stopPropagation()
            if (event.key === 'Tab') {
              sceneButton.current?.focus({ preventScroll: true })
              setMenuOpen(false)
            }
          }}>
          {canvases.map(scene => <Menu.Item key={scene.id} aria-current={scene.id === activeCanvasId || undefined}
            rightSection={scene.id === activeCanvasId ? <IconCheck size={15} aria-hidden="true" /> : undefined}
            onClick={event => {
              switchProjectCanvas(scene.id)
              if (event.detail === 0) sceneButton.current?.focus({ preventScroll: true })
            }}>{scene.name}</Menu.Item>)}
        </Menu.Dropdown>
      </Menu>
      <button
        type="button"
        className={cn(
          'inline-flex h-8 items-center gap-1 border-0 border-l border-oxlyc-line bg-transparent px-2.5',
          'cursor-pointer text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
        )}
        onClick={handleCreate}
        aria-label={t('generationCommon.canvas.scene.create')}
        title={t('generationCommon.canvas.scene.create')}
      >
        <IconPlus size={15} stroke={1.8} aria-hidden="true" />
        <span className="canvas-scene-switcher__create-label">{t('generationCommon.canvas.scene.create')}</span>
      </button>
      {projectId && <DramaAssetsEntry key={projectId} projectId={projectId} />}
      {projectId && active && <SceneBlockingEntry key={projectId + ':' + active.id} projectId={projectId} canvasId={active.id} sceneName={sceneName} eventOnly />}
    </div>
  )
}
