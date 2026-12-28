import React from 'react'
import { useTranslation } from 'react-i18next'
import { playingCanvasAudio } from '../../../../media/audioWaveformSession'
import { IconAdjustmentsHorizontal, IconPlus, IconX } from '../../../../vendor/tablerIcons'
import { promptDialog } from '../../../../design'
import { lazyWithChunkBoundary } from '../../../../ui/chunkBoundary'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { BUILTIN_CATEGORIES } from '../../../project/projectCategories'
import { ThinkingOrb } from './ThinkingOrb'
import { CategoryFlow } from './CategoryFlow'
import { canvasTheme } from '../canvasThemePreference'
import { ORB_STYLES } from './thinkingOrbs.js'
import { CanvasOrbBoard } from '../orbNavigation/CanvasOrbBoard'
import { AUDIO_REVEAL_EVENT, type AudioRevealTarget } from '../../../assets/audioSaveFeedback'
import type { VoiceDraftFocus } from '../../../assets/voiceDraftDelivery'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../../agent/canvasChatReferences'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import type { CanvasAppearance } from '../canvasAppearancePreference'
import './canvasCategoryNavigation.css'
import { useMigrateAudioClassifications } from '../../../assets/audioClassifications'

const CategoryTree = lazyWithChunkBoundary('i18n:sidebar.categoryPanel', () => import('../../../sidebar/CategoryTree'))
const LAST_STYLE_KEY = 'oxlyc.canvas-category-orb.v1'
function nextStyleOffset(): number {
  let previous = -1
  try {
    const stored = localStorage.getItem(LAST_STYLE_KEY)
    if (stored !== null) previous = Number(stored)
  } catch { /* Private storage still permits random animations. */ }
  const count = ORB_STYLES.length
  return Number.isInteger(previous) && previous >= 0 && previous < count
    ? (previous + 1 + Math.floor(Math.random() * (count - 1))) % count
    : Math.floor(Math.random() * count)
}

export function CanvasCategoryNavigation({ appearance }: { appearance?: CanvasAppearance }): React.JSX.Element {
  useMigrateAudioClassifications()
  const projectId = useProjectCanvasStore((state) => state.projectId)
  const canvasId = useProjectCanvasStore((state) => state.activeCanvasId)
  return <CategorySession key={`${projectId}:${canvasId}`} appearance={appearance} />
}

function CategorySession({ appearance }: { appearance?: CanvasAppearance }): React.JSX.Element {
  const { t } = useTranslation()
  const theme = canvasTheme.useValue()
  const categories = useWorkbenchStore((state) => state.categories)
  const activeId = useWorkbenchStore((state) => state.activeCategoryId)
  const setActive = useWorkbenchStore((state) => state.setActiveCategoryId)
  const [styleOffset] = React.useState(nextStyleOffset)
  const [hovered, setHovered] = React.useState<string | null>(null)
  const [focused, setFocused] = React.useState<string | null>(null)
  const [managing, setManaging] = React.useState(false)
  const [showResults, setShowResults] = React.useState(false)
  const [audioCreation, setAudioCreation] = React.useState(false)
  const [revealRequest, setRevealRequest] = React.useState<AudioRevealTarget>()
  const audioOpen = !showResults && activeId === 'audio' && !audioCreation
  React.useEffect(() => { if (activeId !== 'audio') setAudioCreation(false) }, [activeId])
  // The scoped focus request survives a switch from a different workspace. Only
  // explicit draft requests should bypass the usual sound-library landing page.
  React.useLayoutEffect(() => {
    const revealDraft = (event: Event) => {
      const target = (event as CustomEvent<VoiceDraftFocus>).detail
      if (target?.openAudioCreation !== true || target.kind !== 'node') return
      const project = useProjectCanvasStore.getState()
      if (target.projectId !== project.projectId || target.canvasId !== project.activeCanvasId) return
      if (!useGenerationCanvasStore.getState().nodes.some(node => node.id === target.id && node.categoryId === 'audio')) return
      setManaging(false)
      setShowResults(false)
      setAudioCreation(true)
    }
    window.addEventListener(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, revealDraft)
    return () => window.removeEventListener(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, revealDraft)
  }, [])
  const root = React.useRef<HTMLDivElement>(null)
  // Results and the sound library cover the editor without unmounting its nodes.
  React.useLayoutEffect(() => {
    if ((showResults || audioOpen) && root.current) playingCanvasAudio(root.current.ownerDocument)?.pause()
  }, [showResults, audioOpen])
  const manageButton = React.useRef<HTMLButtonElement>(null)
  const visible = React.useMemo(() => (categories.length ? categories : BUILTIN_CATEGORIES)
    .filter((category) => !category.isHidden).slice().sort((a, b) => a.order - b.order), [categories])

  React.useEffect(() => {
    const element = root.current
    if (!element) return
    const view = (event: Event) => {
      const target = (event as CustomEvent<AudioRevealTarget>).detail
      if (!target?.url || !target.projectId || target.projectId !== useProjectCanvasStore.getState().projectId) return
      event.preventDefault()
      setManaging(false)
      setShowResults(false)
      setAudioCreation(false)
      setActive('audio')
      setRevealRequest(target)
    }
    element.addEventListener(AUDIO_REVEAL_EVENT, view)
    return () => element.removeEventListener(AUDIO_REVEAL_EVENT, view)
  }, [setActive])
  React.useEffect(() => { if (!audioOpen) setRevealRequest(undefined) }, [audioOpen])

  React.useEffect(() => {
    try { localStorage.setItem(LAST_STYLE_KEY, String(styleOffset)) } catch { /* Optional preference. */ }
  }, [styleOffset])
  React.useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const resize = () => {
      element.dataset.compact = String(element.clientWidth < 600)
      element.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  React.useEffect(() => {
    root.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, showResults])
  React.useEffect(() => {
    if (!managing) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-category-context-menu], [data-confirm-dialog]')) return
      if (event.target instanceof Node && !root.current?.contains(event.target)) setManaging(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [managing])

  const addCategory = async () => {
    const identity = useProjectCanvasStore.getState()
    const name = await promptDialog({ title: t('sidebar.newGroup'), confirmLabel: t('common.create') })
    const current = useProjectCanvasStore.getState()
    if (!name?.trim() || current.projectId !== identity.projectId || current.activeCanvasId !== identity.activeCanvasId) return
    const category = useWorkbenchStore.getState().addCategory(name)
    if (category) { setShowResults(false); setActive(category.id) }
  }

  const resultsButton = <button key="results" type="button" className="canvas-category-item" data-canvas-view="results"
    aria-label={t('libraries.sidebar.results')} aria-pressed={showResults}
    onPointerEnter={() => setHovered('results')} onPointerLeave={() => setHovered(null)}
    onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setFocused('results') }} onBlur={() => setFocused(null)}
    onClick={() => { setManaging(false); setShowResults(true) }}>
    <ThinkingOrb styleIndex={(styleOffset + 35) % ORB_STYLES.length} selected={showResults} active={hovered === 'results' || focused === 'results'} />
    <span className="canvas-category-label">{t('libraries.sidebar.results')}</span>
    <span className="canvas-category-indicator" aria-hidden="true" />
  </button>

  return <><div ref={root} className="canvas-category-navigation" data-canvas-pointer-lock="true"
    onPointerDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      // Switching categories leaves focus on the button. Forward shortcuts to
      // the node canvas only, never through the results or audio library.
      if (!showResults && (activeId !== 'audio' || audioCreation) && !event.altKey &&
          event.target instanceof Element && event.target.closest('button[data-category-id], button[data-node-id]')) {
        const mod = event.ctrlKey || event.metaKey
        if (mod && ['a', 'c', 'v', 'd', 'z', 'y'].includes(event.key.toLowerCase())) return
        if (!mod && !event.shiftKey && event.key === 'Delete') return
      }
      event.stopPropagation()
      if (event.key === 'Escape' && managing) { setManaging(false); manageButton.current?.focus() }
      else if (event.key === 'Escape' && showResults) setShowResults(false)
    }}>
    <nav className="canvas-category-strip" aria-label={t('sidebar.groups')}>
      {theme === 'flow' && <CategoryFlow activeId={showResults ? 'results' : activeId} categories={visible} />}
      <div className="canvas-category-items">
        {visible.map((category, index) => {
          const selected = !showResults && activeId === category.id
          const label = category.isBuiltin
            ? t(`libraries.sidebar.builtinCategory.${category.id}` as 'libraries.sidebar.builtinCategory.shots') : category.name
          return <React.Fragment key={category.id}><button type="button" className="canvas-category-item" data-category-id={category.id}
            aria-label={label} aria-pressed={selected}
            onPointerEnter={() => setHovered(category.id)} onPointerLeave={() => setHovered(null)}
            onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setFocused(category.id) }} onBlur={() => setFocused(null)}
            onClick={() => { setShowResults(false); setAudioCreation(false); setActive(category.id) }}>
            <ThinkingOrb styleIndex={(styleOffset + index * 7) % ORB_STYLES.length} selected={selected} active={hovered === category.id || focused === category.id} />
            <span className="canvas-category-label">{label}</span>
            <span className="canvas-category-indicator" aria-hidden="true" />
          </button>{category.id === 'audio' ? resultsButton : null}</React.Fragment>
        })}
        {!visible.some((category) => category.id === 'audio') ? resultsButton : null}
      </div>
      <div className="canvas-category-actions">
        <button type="button" className="canvas-category-action" aria-label={t('sidebar.newGroup')} title={t('sidebar.newGroup')} onClick={() => void addCategory()}><IconPlus size={17} /></button>
        <button ref={manageButton} type="button" className="canvas-category-action" aria-label={t('libraries.sidebar.manageGroups')} title={t('libraries.sidebar.manageGroups')}
          aria-expanded={managing} onClick={() => { setShowResults(false); setManaging((value) => !value) }}><IconAdjustmentsHorizontal size={17} /></button>
      </div>
    {managing && <section className="canvas-category-manager" aria-label={t('libraries.sidebar.manageGroups')}>
      <header><strong>{t('libraries.sidebar.manageGroups')}</strong><button type="button" aria-label={t('common.close')} onClick={() => { setManaging(false); manageButton.current?.focus() }}><IconX size={16} /></button></header>
      <React.Suspense fallback={null}><CategoryTree categories={categories} portalMenus
        onShowNodeCanvas={(id) => { setShowResults(false); setAudioCreation(id === 'audio') }} /></React.Suspense>
    </section>}
    </nav>
  </div>
    {showResults && <CanvasOrbBoard view="generated" appearance={appearance} onBack={() => setShowResults(false)} />}
    {audioOpen && <CanvasOrbBoard key="audio-library" view="assets" audioLibrary revealRequest={revealRequest} appearance={appearance} onBack={() => setAudioCreation(true)} />}
  </>
}
