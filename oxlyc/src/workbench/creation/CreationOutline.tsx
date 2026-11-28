import React from 'react'
import { IconChevronDown, IconChevronRight, IconMovie, IconSparkles, IconUpload, IconVideo } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { alertDialog, confirmDialog } from '../../design'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { parseScriptScenes, scriptTextToTiptapContent, shotBelongsToScene, type ScriptScene } from './scriptOutline'
import {
  FULL_DOCUMENT_SCENE_CODE,
  latestDirectorPromptArchiveForScene,
  type ArchivedPromptSelection,
} from './directorPromptArchive'
import ScenePromptArchiveTree from './ScenePromptArchiveTree'
import { useDirectorPromptArchiveStore } from './directorPromptArchiveStore'

function focusShot(index: number, openStoryboard: () => void): void {
  openStoryboard()
  window.setTimeout(() => {
    document.querySelector(`[data-storyboard-shot-index="${index}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, 0)
}

type Props = {
  activeSceneId: string | null
  activeShotIndex: number | null
  activePromptKey: string
  onSelectFull: () => void
  onSelectScene: (scene: ScriptScene) => void
  onSelectShot: (index: number) => void
  onSelectPrompt: (selection: ArchivedPromptSelection) => void
  starfieldEnabled: boolean
  onToggleStarfield: () => void
}

export default function CreationOutline({ activeSceneId, activeShotIndex, activePromptKey, onSelectFull, onSelectScene, onSelectShot, onSelectPrompt, starfieldEnabled, onToggleStarfield }: Props): JSX.Element {
  const { t } = useTranslation()
  const workbenchDocument = useWorkbenchStore((state) => state.workbenchDocument)
  const setWorkbenchDocument = useWorkbenchStore((state) => state.setWorkbenchDocument)
  const storyboardPlan = useWorkbenchStore((state) => state.storyboardPlan)
  const directorPromptArchive = useDirectorPromptArchiveStore((state) => state.entries)
  const setStoryboardEditorOpen = useWorkbenchStore((state) => state.setStoryboardEditorOpen)
  const text = React.useMemo(() => extractWorkbenchDocumentText(workbenchDocument), [workbenchDocument])
  const scenes = React.useMemo(() => parseScriptScenes(text), [text])
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set())
  const [importing, setImporting] = React.useState(false)
  const fullPromptArchive = latestDirectorPromptArchiveForScene(directorPromptArchive, FULL_DOCUMENT_SCENE_CODE)

  React.useEffect(() => {
    setExpanded((current) => {
      const next = new Set(current)
      for (const scene of scenes) next.add(scene.id)
      return next
    })
  }, [scenes.map((scene) => scene.id).join('|')])

  const importScript = async (): Promise<void> => {
    if (!window.oxlycDesktop?.script?.import || importing) return
    if (text.trim()) {
      const confirmed = await confirmDialog({
        title: t('creationOutline.importTitle'),
        message: t('creationOutline.replaceMessage'),
        confirmLabel: t('creationOutline.continueImport'),
        cancelLabel: t('common.cancel'),
      })
      if (!confirmed) return
    }
    setImporting(true)
    try {
      const result = await window.oxlycDesktop.script.import()
      if (!result.ok) {
        await alertDialog({ title: t('creationOutline.importFailed'), message: result.error || t('creationOutline.readFailed') })
        return
      }
      if (result.canceled || !result.text) return
      const title = (result.fileName || t('creationOutline.importTitle')).replace(/\.[^.]+$/, '')
      setWorkbenchDocument({
        version: 1,
        title,
        contentJson: { type: 'doc', content: scriptTextToTiptapContent(result.text) },
        updatedAt: Date.now(),
      })
      setStoryboardEditorOpen(false)
    } catch (error) {
      await alertDialog({ title: t('creationOutline.importFailed'), message: error instanceof Error ? error.message : String(error) })
    } finally {
      setImporting(false)
    }
  }

  const shots = storyboardPlan?.shots || []
  const orphanShots = scenes.length > 1
    ? shots.filter((shot) => !scenes.some((scene) => shotBelongsToScene(shot, scene)))
    : []

  return (
    <aside className="creation-outline w-[210px] min-w-[180px] min-h-0 shrink-0 flex flex-col border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper overflow-hidden">
      <div className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 border-b border-oxlyc-line">
        <div className="min-w-0">
          <div className="text-body-sm font-semibold text-oxlyc-ink">{t('creationOutline.title')}</div>
          <div className="text-micro text-oxlyc-ink-40">{t('creationOutline.subtitle')}</div>
        </div>
        <button
          type="button"
          onClick={() => void importScript()}
          disabled={importing || !window.oxlycDesktop?.script?.import}
          className="h-7 px-2 inline-flex items-center gap-1 rounded-oxlyc-sm border border-oxlyc-line text-micro font-medium text-oxlyc-ink-60 hover:bg-oxlyc-ink-10 disabled:opacity-40"
          title={t('creationOutline.importHint')}
        >
          <IconUpload size={14} stroke={1.7} />
          {importing ? t('creationOutline.importing') : t('creationOutline.upload')}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-2 px-2">
        <button
          type="button"
          onClick={() => { setStoryboardEditorOpen(false); onSelectFull() }}
          className={cn(
            'mb-1 w-full h-9 px-2 flex items-center gap-2 rounded-oxlyc-sm text-left text-caption font-semibold',
            activeSceneId === null ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'text-oxlyc-ink-60 hover:bg-oxlyc-ink-10',
          )}
        >
          <IconMovie size={14} stroke={1.6} /> {t('creationOutline.full')}
        </button>
        {fullPromptArchive ? (
          <div className="ml-[13px] pl-[13px] mb-1 border-l border-oxlyc-line" role="group">
            <ScenePromptArchiveTree
              entry={fullPromptArchive}
              selectedKey={activePromptKey}
              onSelect={onSelectPrompt}
            />
          </div>
        ) : null}
        {scenes.length === 0 ? (
          <div className="px-2 py-3 text-caption leading-5 text-oxlyc-ink-40">
            {text.trim() ? t('creationOutline.noScenes') : t('creationOutline.empty')}
          </div>
        ) : (
          <div className="space-y-0.5" role="tree" aria-label={t('creationOutline.scenesAria')}>
            {scenes.map((scene) => {
              const sceneShots = shots.filter((shot) => shotBelongsToScene(shot, scene) || (scenes.length === 1 && !shot.sceneId))
              const promptArchive = latestDirectorPromptArchiveForScene(directorPromptArchive, scene.code)
              const isOpen = expanded.has(scene.id)
              return (
                <div key={scene.id} role="treeitem" aria-expanded={isOpen}>
                  <div className={cn('group flex items-center rounded-oxlyc-sm', activeSceneId === scene.id ? 'bg-oxlyc-accent-soft' : 'hover:bg-oxlyc-ink-10')}>
                    <button
                      type="button"
                      onClick={() => setExpanded((current) => {
                        const next = new Set(current)
                        if (next.has(scene.id)) next.delete(scene.id)
                        else next.add(scene.id)
                        return next
                      })}
                      className="size-7 shrink-0 grid place-items-center text-oxlyc-ink-30"
                      aria-label={isOpen ? t('creationOutline.collapseScene') : t('creationOutline.expandScene')}
                    >
                      {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setStoryboardEditorOpen(false); onSelectScene(scene) }}
                      className="min-w-0 flex-1 h-8 flex items-center gap-1.5 pr-2 text-left"
                      title={scene.title}
                    >
                      <IconMovie size={14} stroke={1.6} className="shrink-0 text-oxlyc-accent" />
                      <span className={cn('truncate text-caption font-medium', activeSceneId === scene.id ? 'text-oxlyc-accent' : 'text-oxlyc-ink-70')}>{scene.title}</span>
                    </button>
                  </div>
                  {isOpen && (sceneShots.length > 0 || promptArchive) ? (
                    <div className="ml-[13px] pl-[13px] border-l border-oxlyc-line" role="group">
                      {sceneShots.map((shot) => (
                        <button
                          type="button"
                          key={shot.index}
                          onClick={() => { onSelectShot(shot.index); focusShot(shot.index, () => setStoryboardEditorOpen(true)) }}
                          className={cn(
                            'relative w-full min-h-8 py-1 pr-2 flex items-start gap-1.5 text-left text-caption rounded-r-oxlyc-sm',
                            activeShotIndex === shot.index ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'text-oxlyc-ink-50 hover:bg-oxlyc-ink-10 hover:text-oxlyc-ink-70',
                            'before:absolute before:-left-[13px] before:top-4 before:w-2.5 before:border-t before:border-oxlyc-line',
                          )}
                          title={shot.prompt}
                        >
                          <IconVideo size={13} stroke={1.6} className="shrink-0 mt-0.5" />
                          <span className="min-w-0">
                            <span className="block font-medium">{t('creationOutline.shot', { index: shot.index })}</span>
                            <span className="block truncate text-micro text-oxlyc-ink-30">{shot.prompt || t('creationOutline.pendingPrompt')}</span>
                          </span>
                        </button>
                      ))}
                      {promptArchive ? (
                        <ScenePromptArchiveTree
                          entry={promptArchive}
                          selectedKey={activePromptKey}
                          onSelect={onSelectPrompt}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
            {orphanShots.length > 0 ? (
              <div className="mt-2 pt-2 border-t border-oxlyc-line">
                <div className="px-2 pb-1 text-micro font-medium text-oxlyc-ink-30">{t('creationOutline.orphanShots')}</div>
                {orphanShots.map((shot) => (
                  <button
                    key={shot.index}
                    type="button"
                    onClick={() => { onSelectShot(shot.index); focusShot(shot.index, () => setStoryboardEditorOpen(true)) }}
                    className="w-full h-8 px-2 flex items-center gap-1.5 rounded-oxlyc-sm text-caption text-oxlyc-ink-50 hover:bg-oxlyc-ink-10"
                  >
                    <IconVideo size={13} /> {t('creationOutline.shot', { index: shot.index })}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
      <div className="shrink-0 flex flex-col gap-1.5 px-2.5 py-2 border-t border-oxlyc-line">
        <button
          type="button"
          className="creation-background-toggle inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-caption text-oxlyc-ink-60 transition-colors hover:bg-oxlyc-ink-10"
          data-active={starfieldEnabled ? 'true' : undefined}
          aria-pressed={starfieldEnabled}
          title={t('creationAi.workspace.backgroundToggleHint')}
          onClick={onToggleStarfield}
        >
          <IconSparkles size={14} stroke={1.7} aria-hidden="true" />
          <span className="truncate">{t('creationAi.workspace.starfieldBackground')}</span>
        </button>
        <div className="px-0.5 text-micro leading-4 text-oxlyc-ink-40">{t('creationOutline.delivery')}</div>
      </div>
    </aside>
  )
}
