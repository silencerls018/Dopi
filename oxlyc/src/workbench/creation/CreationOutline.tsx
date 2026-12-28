import React from 'react'
import { IconChevronDown, IconChevronRight, IconMovie, IconSparkles, IconUpload, IconVideo } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { shotBelongsToScene, type ScriptScene } from './scriptOutline'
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
  scenes: ScriptScene[]
  text: string
  activeSceneId: string | null
  activeShotIndex: number | null
  activePromptKey: string
  onSelectFull: () => void
  onSelectScene: (scene: ScriptScene) => void
  onSelectShot: (index: number, scene?: ScriptScene) => void
  onSelectPrompt: (selection: ArchivedPromptSelection) => void
  importing: boolean
  importScript: () => void
  onReview?: () => void
}

export default function CreationOutline({ scenes, text, activeSceneId, activeShotIndex, activePromptKey, onSelectFull, onSelectScene, onSelectShot, onSelectPrompt, importing, importScript, onReview }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const storyboardPlan = useWorkbenchStore((state) => state.storyboardPlan)
  const directorPromptArchive = useDirectorPromptArchiveStore((state) => state.entries)
  const setStoryboardEditorOpen = useWorkbenchStore((state) => state.setStoryboardEditorOpen)
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const fullPromptArchive = latestDirectorPromptArchiveForScene(directorPromptArchive, FULL_DOCUMENT_SCENE_CODE)

  // Keep manual folds while editing the text of an existing scene.
  const sceneIds = JSON.stringify(scenes.map(scene => scene.id))
  React.useEffect(() => { setCollapsed(new Set()) }, [sceneIds])

  const shots = storyboardPlan?.shots || []
  const orphanShots = scenes.length > 1
    ? shots.filter((shot) => !scenes.some((scene) => shotBelongsToScene(shot, scene)))
    : []

  return (
    <aside className="creation-outline w-[210px] min-w-[180px] min-h-0 shrink-0 flex flex-col border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper overflow-hidden">
      <div className="creation-outline-header h-11 shrink-0 flex items-center justify-between gap-2 px-3 border-b border-oxlyc-line">
        <div className="min-w-0">
          <div className="text-body-sm font-semibold text-oxlyc-ink">{t('creationAi.studio.outline')}</div>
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
            activeSceneId === null && !activeShotIndex && !activePromptKey ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'text-oxlyc-ink-60 hover:bg-oxlyc-ink-10',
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
            {t('creationAi.studio.noScenes')}
          </div>
        ) : (
          <div className="space-y-0.5" role="tree" aria-label={t('creationOutline.scenesAria')}>
            {scenes.map((scene, order) => {
              const sceneShots = shots.filter((shot) => shotBelongsToScene(shot, scene) || (scenes.length === 1 && !shot.sceneId))
              const promptArchive = latestDirectorPromptArchiveForScene(directorPromptArchive, scene.code)
              const isOpen = !collapsed.has(scene.id)
              return (
                <div key={scene.id} role="treeitem" aria-expanded={isOpen}>
                  {scene.episode && scenes[order - 1]?.episode !== scene.episode &&
                    <div className="scene-episode">{scene.episode}</div>}
                  <div className={cn('creation-scene-row group flex items-center rounded-oxlyc-sm', activeSceneId === scene.id ? 'bg-oxlyc-accent-soft' : 'hover:bg-oxlyc-ink-10')}>
                    {sceneShots.length || promptArchive ? <button
                      type="button"
                      onClick={() => setCollapsed((current) => {
                        const next = new Set(current)
                        if (next.has(scene.id)) next.delete(scene.id)
                        else next.add(scene.id)
                        return next
                      })}
                      className="size-7 shrink-0 grid place-items-center text-oxlyc-ink-30"
                      aria-label={isOpen ? t('creationOutline.collapseScene') : t('creationOutline.expandScene')}
                    >
                      {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                    </button> : <span className="creation-scene-indent" />}
                    <button
                      type="button"
                      onClick={() => { setStoryboardEditorOpen(false); onSelectScene(scene) }}
                      className="min-w-0 flex-1 h-8 flex items-center gap-1.5 pr-2 text-left"
                      aria-current={activeSceneId === scene.id ? 'true' : undefined}
                      title={scene.title}
                    >
                      {scene.inferred ? <span className="scene-hint" aria-label={t('creationAi.studio.inferred')}>◇</span>
                        : <IconMovie size={14} stroke={1.6} className="shrink-0 text-oxlyc-accent" />}
                      <span className={cn('truncate text-caption font-medium', activeSceneId === scene.id ? 'text-oxlyc-accent' : 'text-oxlyc-ink-70')}>{scene.episode && !scene.title.startsWith(scene.code) ? scene.code + '  ' : ''}{scene.title}</span>
                    </button>
                  </div>
                  {isOpen && (sceneShots.length > 0 || promptArchive) ? (
                    <div className="ml-[13px] pl-[13px] border-l border-oxlyc-line" role="group">
                      {sceneShots.map((shot) => (
                        <button
                          type="button"
                          key={shot.index}
                          onClick={() => { onSelectShot(shot.index, scene); focusShot(shot.index, () => setStoryboardEditorOpen(true)) }}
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
      {onReview && <button type="button" className="creation-review-entry" disabled={importing} onClick={onReview}>
        <IconSparkles size={16}/>{t('creationAi.review.title')}
      </button>}
      <footer className="creation-note creation-counts">
        <span>{t('creationAi.studio.scenes', { count: scenes.length })}</span>
        <span>{t('creationAi.studio.words', { count: text.replace(/\s/g, '').length })}</span>
      </footer>
    </aside>
  )
}
