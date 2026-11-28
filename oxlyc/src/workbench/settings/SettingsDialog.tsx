import React from 'react'
import { useTranslation } from 'react-i18next'
import { Portal } from '@mantine/core'
import { IconAdjustmentsHorizontal, IconBrain, IconFolder, IconInfoCircle, IconSparkles, IconUserCheck, IconServerBolt } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { SettingsFrame } from './SettingsFrame'
import { SettingsGroup } from './SettingsGroup'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { getAppLocale, setAppLocale, SUPPORTED_LOCALES, type AppLocale } from '../../i18n'
import { ScreenshotHotkeySection } from './ScreenshotHotkeySection'
import { CanvasGestureSection } from './CanvasGestureSection'
import { PreviewCacheSection } from './PreviewCacheSection'
import { GpuAccelerationSection } from './GpuAccelerationSection'
import { WorkAnimationSection } from './WorkAnimationSection'
import { ConnectionHighlightSection } from './ConnectionHighlightSection'
import { CanvasCursorSection } from './CanvasCursorSection'
import { ProjectLocationSection } from './ProjectLocationSection'
import { NotificationSettingsSection } from './NotificationSettingsSection'
import { PromptTextColorSection } from './PromptTextColorSection'
import { VideoPromptSectionsSection } from './VideoPromptSectionsSection'
import './modelConnections.css'
import { useLibtvConnection } from './useLibtvConnection'

const AboutSection = lazyWithChunkBoundary('关于', () => import('./AboutSection').then(m => ({ default: m.AboutSection })))
const AiModelsSection = lazyWithChunkBoundary('AI 与模型', () => import('./AiModelsSection').then(m => ({ default: m.AiModelsSection })))
const AgentRuntimeSettings = lazyWithChunkBoundary('AI 运行环境', () => import('./AgentRuntimeSettings').then(m => ({ default: m.AgentRuntimeSettings })))
const RoleManagementSection = lazyWithChunkBoundary('剧组角色', () => import('./RoleManagementSection').then(m => ({ default: m.RoleManagementSection })))
const CreationPresetsSection = lazyWithChunkBoundary('创作预设', () => import('./CreationPresetsSection').then(m => ({ default: m.CreationPresetsSection })))
const MusicSettingsSection = lazyWithChunkBoundary('音乐', () => import('../music/MusicSettingsSection').then(m => ({ default: m.MusicSettingsSection })))

// 语言用「母语名」直读，不随界面语言翻译——换语言时两个名字都稳定可认（沿用 PR#50 的判断）。
const LOCALE_LABEL_KEY: Record<AppLocale, string> = { 'zh-CN': 'common.chinese', en: 'common.english' }

// 模型与服务共用入口；models / libtv 保留为直达对应内容的兼容路由。
export type SettingsTab = 'file' | 'ai' | 'models' | 'libtv' | 'music' | 'presets' | 'roles' | 'general' | 'runtime' | 'about'

const TABS: { id: SettingsTab; icon: React.ElementType; labelKey: string }[] = [
  { id: 'file', icon: IconFolder, labelKey: 'settings.tab.file' },
  { id: 'ai', icon: IconBrain, labelKey: 'settings.tab.ai' },
  { id: 'music', icon: IconSparkles, labelKey: 'settings.tab.music' },
  { id: 'presets', icon: IconSparkles, labelKey: 'settings.tab.presets' },
  { id: 'roles', icon: IconUserCheck, labelKey: 'settings.tab.roles' },
  { id: 'general', icon: IconAdjustmentsHorizontal, labelKey: 'settings.tab.general' },
  { id: 'runtime', icon: IconServerBolt, labelKey: 'settings.tab.runtime' },
  { id: 'about', icon: IconInfoCircle, labelKey: 'settings.tab.about' },
]

export function SettingsDialog({ onClose, initialTab = 'file' }: { onClose: () => void; initialTab?: SettingsTab }): JSX.Element {
  const { t } = useTranslation()
  const dialogRef = React.useRef<HTMLDivElement>(null)
  const [tab, setTab] = React.useState<SettingsTab>(initialTab)
  const libtvConnection = useLibtvConnection()
  const visibleTab = tab === 'models' || tab === 'libtv' ? 'ai' : tab
  // t 随语言变化重渲，渲染时读 getAppLocale() 即拿最新值（沿用 LanguageMenuButton 的做法）。
  const locale = getAppLocale()
  const [enabled, setEnabled] = React.useState(false)
  const [dir, setDir] = React.useState('')
  const [a2aEnabled, setA2aEnabled] = React.useState(false)
  const [sessionSearchEnabled, setSessionSearchEnabled] = React.useState(false)
  const [a2aBusy, setA2aBusy] = React.useState(false)
  const [a2aError, setA2aError] = React.useState('')

  React.useEffect(() => setTab(initialTab), [initialTab])

  // 打开时读当前偏好（主进程 download-prefs.json）。
  React.useEffect(() => {
    void getDesktopBridge()
      ?.assets?.getAutoSavePrefs?.()
      .then((prefs) => {
        if (!prefs) return
        setEnabled(Boolean(prefs.enabled))
        setDir(String(prefs.dir || ''))
      })
      .catch(() => undefined)
  }, [])

  React.useEffect(() => {
    void getDesktopBridge()?.settings?.collaboration?.get()
      .then((value) => {
        setA2aEnabled(Boolean(value?.a2aEnabled))
        setSessionSearchEnabled(Boolean(value?.sessionSearchEnabled))
      })
      .catch(() => undefined)
  }, [])

  const toggleA2a = React.useCallback(async (next: boolean): Promise<void> => {
    const api = getDesktopBridge()?.settings?.collaboration
    if (!api || a2aBusy) return
    setA2aBusy(true)
    setA2aError('')
    try {
      const stored = await api.set({ a2aEnabled: next, sessionSearchEnabled })
      setA2aEnabled(Boolean(stored.a2aEnabled))
    } catch {
      setA2aError(t('settings.general.a2aApplyFailed'))
    } finally {
      setA2aBusy(false)
    }
  }, [a2aBusy, sessionSearchEnabled, t])

  const toggleSessionSearch = React.useCallback(async (next: boolean): Promise<void> => {
    const api = getDesktopBridge()?.settings?.collaboration
    if (!api || a2aBusy) return
    setA2aBusy(true)
    setA2aError('')
    try {
      const stored = await api.set({ a2aEnabled, sessionSearchEnabled: next })
      setSessionSearchEnabled(Boolean(stored.sessionSearchEnabled))
    } catch {
      setA2aError(t('settings.general.sessionSearchApplyFailed'))
    } finally {
      setA2aBusy(false)
    }
  }, [a2aBusy, a2aEnabled, t])

  // capture 阶段拦 Esc：先于画布/素材库的 window keydown 关自己（不误触删节点等）。
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('[data-settings-inline-edit]')) return
        const nestedDialog = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null
        if (nestedDialog && nestedDialog !== dialogRef.current) return
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const persist = React.useCallback((nextEnabled: boolean, nextDir: string): void => {
    void getDesktopBridge()?.assets?.setAutoSavePrefs?.({ enabled: nextEnabled, dir: nextDir }).catch(() => undefined)
  }, [])

  const onToggle = (next: boolean): void => {
    setEnabled(next)
    persist(next, dir)
  }
  const onPickDir = async (): Promise<void> => {
    const res = await getDesktopBridge()?.assets?.pickSaveDir?.()
    if (res?.dir) {
      setDir(res.dir)
      persist(enabled, res.dir)
    }
  }

  return (
    <Portal>
      <div
        ref={dialogRef}
        className="fixed inset-0 z-[9000] flex items-center justify-center bg-oxlyc-scrim p-4"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <SettingsFrame tabs={TABS} tab={visibleTab} onTabChange={id => setTab(id as SettingsTab)} onClose={onClose}>
            {tab === 'file' ? (
              <div>
                <section className="mb-6 rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper p-5">


                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-body-sm text-oxlyc-ink">{t('settings.file.autoSave')}</span>
                  <DesignSwitch
                    checked={enabled}
                    onChange={(event) => onToggle(event.currentTarget.checked)}
                    aria-label={t('settings.file.autoSave')}
                  />
                </div>
                <div className="mb-4 text-caption leading-relaxed text-oxlyc-ink-40">{t('settings.file.autoSaveHint')}</div>

                <div className={cn('mb-5', !enabled && 'pointer-events-none opacity-45')}>
                  <div className="mb-1.5 text-caption text-oxlyc-ink-60">{t('settings.file.saveTo')}</div>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1 truncate rounded-oxlyc-sm bg-oxlyc-ink-05 px-2.5 py-2 font-mono text-caption text-oxlyc-ink-60">
                      {dir || t('settings.file.noDir')}
                    </div>
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => void onPickDir()}
                      className="inline-flex flex-none items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-2 text-caption text-oxlyc-ink cursor-pointer hover:bg-oxlyc-ink-05 disabled:cursor-not-allowed"
                    >
                      <IconFolder size={14} stroke={1.7} aria-hidden="true" /> {t('settings.file.pick')}
                    </button>
                  </div>
                </div>

                </section>
                <ProjectLocationSection />
              </div>
            ) : visibleTab === 'ai' ? (
              <AiModelsSection view={tab === 'models' ? 'api' : 'accounts'} onViewChange={view => setTab(view === 'api' ? 'models' : 'ai')} onOpenRoles={() => setTab('roles')} libtvConnection={libtvConnection} initialAccount={tab === 'libtv' ? 'libtv' : undefined} />
            ) : tab === 'runtime' ? (
              <AgentRuntimeSettings />
            ) : tab === 'music' ? (
              <MusicSettingsSection />
            ) : tab === 'presets' ? (
              <CreationPresetsSection />
            ) : tab === 'roles' ? (
              <div>
                <RoleManagementSection />
              </div>
            ) : tab === 'general' ? (
              <div>
                <div className="mb-6 rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper p-5">
                  <VideoPromptSectionsSection />
                </div>
                <SettingsGroup title={t('settings.design.general.collaboration')}>
                <div className="mb-5 border-b border-oxlyc-line pb-4">
                  <div className="mb-1.5 flex items-center justify-between gap-3">
                    <span className="text-body-sm text-oxlyc-ink">{t('settings.general.a2a')}</span>
                    <DesignSwitch
                      checked={a2aEnabled}
                      disabled={a2aBusy}
                      onChange={(event) => void toggleA2a(event.currentTarget.checked)}
                      aria-label={t('settings.general.a2a')}
                    />
                  </div>
                  <div className="text-caption leading-relaxed text-oxlyc-ink-40">
                    {a2aBusy ? t('settings.general.a2aApplying') : t('settings.general.a2aHint')}
                  </div>
                  {a2aError ? <div className="mt-1.5 text-caption text-oxlyc-danger">{a2aError}</div> : null}
                </div>
                <div className="mb-5 border-b border-oxlyc-line pb-4">
                  <div className="mb-1.5 flex items-center justify-between gap-3">
                    <span className="text-body-sm text-oxlyc-ink">{t('settings.general.sessionSearch')}</span>
                    <DesignSwitch
                      checked={sessionSearchEnabled}
                      disabled={a2aBusy}
                      onChange={(event) => void toggleSessionSearch(event.currentTarget.checked)}
                      aria-label={t('settings.general.sessionSearch')}
                    />
                  </div>
                  <div className="text-caption leading-relaxed text-oxlyc-ink-40">
                    {a2aBusy ? t('settings.general.sessionSearchApplying') : t('settings.general.sessionSearchHint')}
                  </div>
                </div>
                </SettingsGroup>
                <SettingsGroup title={t('settings.design.general.controls')}>
                  <ScreenshotHotkeySection />
                  <CanvasGestureSection />
                </SettingsGroup>
                <NotificationSettingsSection />
                <PreviewCacheSection />
                <SettingsGroup title={t('settings.design.general.canvas')}>
                <GpuAccelerationSection />
                <WorkAnimationSection />
                <ConnectionHighlightSection />
                <PromptTextColorSection />
                <CanvasCursorSection />
                </SettingsGroup>
                {/* 语言仍住通用设置；外观切换按用户要求迁回窗口标题栏，避免两处入口漂移。
                    ⚠️ 这一步等于改写 PR#50 的判断（当时把语言从「关于」弹窗第三层提到顶栏常驻图标，
                    理由是「换个语言要三步、藏得太深」）。改判的依据：① 首启已按系统语言探测（i18n/index.ts），
                    切换只是「探测错了纠正一次」，10 次里用不到 1 次 = §1.5 的 L4；② PR#50 治的是
                    「弹窗第三层里的一行下拉」不可发现，这里给的是设置「通用」里两个选项平铺可见的分段控件，
                    不是同一个毛病。所以是归位，不是倒退。 */}
                <SettingsGroup title={t('common.language')}>
                  <div className="flex flex-wrap gap-1.5">
                    {SUPPORTED_LOCALES.map((option) => (
                      <button
                        key={option}
                        type="button"
                        data-settings-locale={option}
                        aria-pressed={option === locale}
                        onClick={() => setAppLocale(option)}
                        className={cn(
                          'rounded-oxlyc-sm border px-2.5 py-1.5 text-caption cursor-pointer',
                          'transition-colors duration-[var(--oxlyc-transition-fast)]',
                          option === locale
                            ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-accent'
                            : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
                        )}
                      >
                        {t(LOCALE_LABEL_KEY[option])}
                      </button>
                    ))}
                  </div>

                </SettingsGroup>
              </div>
            ) : (
              <AboutSection onClose={onClose} />
            )}
        </SettingsFrame>
      </div>
    </Portal>
  )
}
