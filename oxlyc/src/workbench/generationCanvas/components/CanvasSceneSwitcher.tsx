import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconChevronLeft, IconChevronRight, IconChevronUp, IconGridDots, IconPlus } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { SceneBlockingEntry } from '../../dramaAssets/SceneBlockingEntry'
import { switchProjectCanvas, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { canvasEpisodeLabel, canvasSceneNumber, groupCanvasEpisodes, type CanvasEpisode } from '../../project/canvasEpisodes'
import { SceneCreate } from './episodeNavigation/SceneCreate'
import { ScenePicker } from './episodeNavigation/ScenePicker'
import { SceneGenerationMark } from './episodeNavigation/SceneGenerationMark'
import { generationDescription, generationMark } from './episodeNavigation/generationLabels'
import { useSceneGeneration } from './episodeNavigation/useSceneGeneration'
import { dockLayout, pickerLayout, revealOffset, sceneChoices, type Choice, type Panel } from './episodeNavigation/navigationModel'
import { useNewCanvases, useSceneDock, useSceneFolder } from './episodeNavigation/useSceneDock'
import './canvasSceneSwitcher.css'

export function CanvasSceneSwitcher({ availableWidth }: { availableWidth: number }) {
  const projectId = useProjectCanvasStore(state => state.projectId)
  return <SceneDock key={projectId} availableWidth={availableWidth} projectId={projectId} />
}

function SceneDock({ availableWidth, projectId }: { availableWidth: number; projectId: string }) {
  const { t, i18n } = useTranslation()
  const en = !i18n.language.startsWith('zh')
  const activeId = useProjectCanvasStore(s => s.activeCanvasId)
  const canvases = useProjectCanvasStore(s => s.canvases)
  const groups = useMemo(() => groupCanvasEpisodes(canvases), [canvases])
  const generation = useSceneGeneration(projectId, activeId, groups)
  const active = canvases.find(entry => entry.id === activeId)
  const current = active ? groups.findIndex(g => g.scenes.includes(active)) : -1
  const currentKey = groups[current]?.key
  const [panel, setPanel] = useState<Panel>()
  const [offset, setOffset] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const wheelAt = useRef(-500)
  const touchX = useRef<number>(undefined)
  const viaDirectory = panel?.kind === 'directory' || !!panel?.viaDirectory
  const key = panel?.kind === 'directory' ? undefined : panel?.key
  const group = groups.find(g => g.key === key)
  const anchor = panel && (viaDirectory ? 'directory' : key ?? 'new')
  const { width, touch } = useSceneDock(root, anchor, availableWidth)
  const layout = dockLayout(availableWidth, groups.length, touch, en)
  const { visible, arrows, tabWidth, arrowWidth } = layout
  const start = revealOffset(offset, groups.length, visible)
  const notice = useNewCanvases(canvases, activeId, !!panel)
  useSceneFolder(projectId, active?.id, active?.name)

  const labelFor = (episode: CanvasEpisode) => episode.number === null ? t('generationCommon.canvas.scene.custom') : canvasEpisodeLabel(episode.number, i18n.language)
  const choices: Choice[] = panel?.kind === 'directory'
    ? groups.map(g => ({
      key: g.key, label: labelFor(g), number: g.number,
      detail: g.number === null || g.scenes.some(entry => canvasSceneNumber(entry) === null)
        ? t('generationCommon.canvas.scene.canvasCount', { count: g.scenes.length })
        : t('generationCommon.canvas.scene.sceneCount', { count: g.scenes.length }),
    }))
    : panel?.kind === 'scenes' && group ? sceneChoices(group) : []
  const menuWidth = panel?.kind === 'create' ? Math.min(width, 310) : pickerLayout(choices, width, touch).width

  const anchorIndex = group && !viaDirectory ? groups.indexOf(group) : -1
  useLayoutEffect(() => {
    setOffset(old => revealOffset(old, groups.length, visible, current))
  }, [current, activeId, visible, groups.length])
  useLayoutEffect(() => {
    if (anchorIndex >= 0) setOffset(old => revealOffset(old, groups.length, visible, anchorIndex))
  }, [anchorIndex, visible, groups.length])
  useLayoutEffect(() => { setPanel(undefined) }, [activeId])
  useEffect(() => {
    if (!panel) return
    if (key && !group) { setPanel(undefined); return }
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setPanel(undefined)
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('focusin', closeOutside, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('focusin', closeOutside, true)
    }
  }, [panel, key, group])

  function dismiss() {
    root.current?.querySelector<HTMLButtonElement>(':scope > [aria-expanded=true]')?.focus({ preventScroll: true })
    setPanel(undefined)
  }

  function page(direction: number) {
    setPanel(undefined)
    setOffset(revealOffset(start + direction * visible, groups.length, visible))
  }

  function openEpisode(episode: string, viaDirectory = false, revealId?: string) {
    if (!viaDirectory) {
      const index = groups.findIndex(g => g.key === episode)
      setOffset(revealOffset(start, groups.length, visible, index))
    }
    setPanel({ kind: 'scenes', key: episode, viaDirectory, revealId })
  }

  function pick(choice: string) {
    if (panel?.kind === 'directory') return openEpisode(choice, true)
    if (group?.scenes.some(scene => scene.id === choice)) {
      // Removing the selected item releases focus to the canvas shortcuts.
      setPanel(undefined)
      setOffset(revealOffset(start, groups.length, visible, groups.indexOf(group)))
      switchProjectCanvas(choice)
    }
  }

  function handleKey(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!panel && !['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      dismiss()
      return
    }
    const tab = e.target instanceof HTMLElement && e.target.closest<HTMLButtonElement>('[data-episode]')
    if (!tab) return
    const i = groups.findIndex(g => g.key === tab.dataset.episode)
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      openEpisode(groups[i].key)
      return
    }
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: groups.length - 1 }
    if (!Object.prototype.hasOwnProperty.call(next, e.key)) return
    e.preventDefault()
    const index = Math.min(groups.length - 1, Math.max(0, next[e.key as keyof typeof next]))
    setPanel(undefined)
    const first = revealOffset(start, groups.length, visible, index)
    setOffset(first)
    requestAnimationFrame(() => root.current?.querySelectorAll<HTMLButtonElement>('[data-episode]')[index - first]?.focus())
  }

  return <>
    <div ref={root} className="canvas-scene-switcher" data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
      style={{ '--scene-tab-gap': layout.tabGap + 'px' } as React.CSSProperties}
      data-canvas-keyboard-lock={panel ? 'true' : undefined} role="group" aria-label={t('generationCommon.canvas.scene.switchScene')}
      onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onKeyDown={handleKey}
      onTouchStart={e => { touchX.current = !panel && e.touches.length === 1 ? e.touches[0].clientX : undefined }}
      onTouchEnd={e => {
        if (touchX.current === undefined || !arrows) return
        const distance = touchX.current - e.changedTouches[0].clientX
        if (Math.abs(distance) > 36) page(Math.sign(distance))
        touchX.current = undefined
      }}
      onWheel={e => {
        e.stopPropagation()
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        if (panel || !arrows || e.ctrlKey || Math.abs(delta) < 2 || performance.now() - wheelAt.current < 200) return
        wheelAt.current = performance.now()
        page(Math.sign(delta))
      }}>
      {layout.all && <button type="button" data-scene-action="directory" title={t('generationCommon.canvas.scene.episodes')} aria-label={t('generationCommon.canvas.scene.episodes')}
        style={{ width: layout.directoryWidth }} aria-haspopup="dialog" aria-expanded={viaDirectory}
        onClick={() => setPanel(viaDirectory ? undefined : { kind: 'directory' })}>
        <IconGridDots size={16} />{layout.fullLabel && t('generationCommon.canvas.scene.episodes')}
      </button>}
      {layout.all && <span className="scene-dock-divider" aria-hidden="true" style={{ width: layout.sectionGap }} />}
      {arrows && <button type="button" className="scene-dock-page" disabled={!start} style={{ width: arrowWidth }} aria-label={t('generationCommon.canvas.scene.previous')}
        onClick={() => page(-1)}><IconChevronLeft size={16} /></button>}
      {groups.slice(start, start + visible).map(episode => {
        const selected = currentKey === episode.key
        const expanded = anchor === episode.key
        const label = labelFor(episode)
        const status = generation.episodes.get(episode.key)
        const mark = generationMark(status)
        const detail = generationDescription(t, status)
        return <button type="button" key={episode.key} data-episode={episode.key} title={detail ? label + ' · ' + detail : label}
          data-generation={mark} aria-description={detail}
          style={{ width: tabWidth }} aria-label={label} aria-current={selected || undefined}
          aria-haspopup="dialog" aria-expanded={expanded}
          onClick={() => expanded ? dismiss() : openEpisode(episode.key)}>
          <span>{label}</span>{!mark && (expanded || selected) && tabWidth >= 72 && label.length < 5 && <IconChevronUp size={12} />}
          <SceneGenerationMark phase={mark} />
        </button>
      })}
      {arrows && <button type="button" className="scene-dock-page" disabled={start + visible >= groups.length} style={{ width: arrowWidth }}
        aria-label={t('generationCommon.canvas.scene.next')} onClick={() => page(1)}><IconChevronRight size={16} /></button>}
      {layout.plus && groups.length > 0 && <span className="scene-dock-divider" aria-hidden="true" style={{ width: layout.sectionGap }} />}
      {layout.plus && <button type="button" data-scene-action="new" title={t('generationCommon.canvas.scene.newEpisode')} aria-label={t('generationCommon.canvas.scene.newEpisode')}
        aria-haspopup="dialog" aria-expanded={anchor === 'new'} style={{ width: layout.createWidth }}
        onClick={() => setPanel(anchor === 'new' ? undefined : { kind: 'create', viaDirectory: false })}>
        <IconPlus size={17} />{layout.longAdd && t('generationCommon.canvas.scene.newEpisode')}
      </button>}
      {panel && <div className="canvas-scene-menu" style={{ '--picker-width': menuWidth + 'px' } as React.CSSProperties}>
        {panel.kind === 'create' ? <SceneCreate group={group ?? null} onDismiss={dismiss} onCreated={() => setPanel(undefined)} /> :
          <ScenePicker key={key ?? 'directory'} directory={!key} label={group ? labelFor(group) : t('generationCommon.canvas.scene.episodes')}
            generation={key ? generation.scenes : generation.episodes}
            choices={choices} width={width} touch={touch} currentKey={key ? activeId : currentKey}
            initialKey={panel.kind === 'directory' ? panel.pageKey : panel.revealId}
            onPick={pick} onCreate={() => setPanel({ kind: 'create', key, viaDirectory })}
            onBack={key && viaDirectory ? () => setPanel({ kind: 'directory', pageKey: key }) : undefined} />}
      </div>}
      {!panel && notice && <button type="button" className="scene-created-note" aria-live="polite" onClick={() => {
        const episode = groups.find(g => g.scenes.some(scene => scene.id === notice.id))
        if (episode) openEpisode(episode.key, false, notice.id)
      }}>{t('generationCommon.canvas.scene.added', { count: notice.count })}<strong>{t('generationCommon.canvas.scene.view')}</strong></button>}
    </div>
    {projectId && active && <SceneBlockingEntry key={projectId + ':' + active.id} projectId={projectId}
      canvasId={active.id} sceneName={active.name} eventOnly />}
  </>
}
