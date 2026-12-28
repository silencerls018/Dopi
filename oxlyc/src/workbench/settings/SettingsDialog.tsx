import React from 'react'
import { useTranslation } from 'react-i18next'
import { Portal } from '@mantine/core'
import { IconAdjustmentsHorizontal, IconBrain, IconFolder, IconInfoCircle, IconMusic, IconPlugConnected, IconServerBolt } from '@tabler/icons-react'
import { AutoSaveSection } from './AutoSaveSection'
import { SettingsFrame } from './SettingsFrame'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { ProjectLocationSection } from './ProjectLocationSection'
import { AudioModelsSection } from './AudioModelsSection'
import './modelConnections.css'

const AboutSection = lazyWithChunkBoundary('关于', () => import('./AboutSection').then(m => ({ default: m.AboutSection })))
const AiModelsSection = lazyWithChunkBoundary('AI 与模型', () => import('./AiModelsSection').then(m => ({ default: m.AiModelsSection })))
const CanvasMcpSection = lazyWithChunkBoundary('画布 MCP', () => import('./CanvasMcpSection'))
const AgentRuntimeSettings = lazyWithChunkBoundary('AI 运行环境', () => import('./AgentRuntimeSettings').then(m => ({ default: m.AgentRuntimeSettings })))
const CrewAdvancedSettings = lazyWithChunkBoundary('高级选项', () => import('./CrewAdvancedSettings').then(m => ({ default: m.CrewAdvancedSettings })))
const GeneralSettings = lazyWithChunkBoundary('通用', () => import('./GeneralSettings'))
const MusicSettingsSection = lazyWithChunkBoundary('音乐', () => import('../music/MusicSettingsSection').then(m => ({ default: m.MusicSettingsSection })))

// 模型与服务共用入口，支持从节点直达指定账号。
export type SettingsTab = 'file' | 'ai' | 'mcp' | 'models' | 'libtv' | 'doubao' | 'tapnow' | 'updream' | 'music' | 'presets' | 'roles' | 'general' | 'runtime' | 'about'

const TABS: { id: SettingsTab; icon: React.ElementType; labelKey: string }[] = [
  { id: 'file', icon: IconFolder, labelKey: 'settings.tab.file' },
  { id: 'ai', icon: IconBrain, labelKey: 'settings.tab.ai' },
  { id: 'mcp', icon: IconPlugConnected, labelKey: 'settings.tab.mcp' },
  { id: 'music', icon: IconMusic, labelKey: 'settings.tab.music' },
  { id: 'general', icon: IconAdjustmentsHorizontal, labelKey: 'settings.tab.general' },
  { id: 'runtime', icon: IconServerBolt, labelKey: 'settings.tab.runtime' },
  { id: 'about', icon: IconInfoCircle, labelKey: 'settings.tab.about' },
]

export function SettingsDialog({ onClose, initialTab = 'file' }: { onClose: () => void; initialTab?: SettingsTab }): React.JSX.Element {
  const { t } = useTranslation()
  const dialogRef = React.useRef<HTMLDivElement>(null)
  const [tab, setTab] = React.useState<SettingsTab>(initialTab)
  const initialAccount = tab === 'libtv' || tab === 'doubao' || tab === 'tapnow' || tab === 'updream' ? tab : undefined
  // Keep old project shortcuts working after consolidating the settings pages.
  const visibleTab = tab === 'models' || tab === 'roles' || initialAccount ? 'ai' : tab === 'presets' ? 'general' : tab
  React.useEffect(() => setTab(initialTab), [initialTab])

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
              <div className="settings-files">
                <AutoSaveSection />
                <ProjectLocationSection />
                <AudioModelsSection />
              </div>
            ) : visibleTab === 'ai' ? (
              <AiModelsSection view={tab === 'models' || tab === 'roles' ? 'api' : 'accounts'} onViewChange={view => setTab(view === 'api' ? 'models' : 'ai')} openProjectApis={tab === 'roles'} initialAccount={initialAccount} />
            ) : tab === 'mcp' ? (
              <CanvasMcpSection />
            ) : tab === 'runtime' ? (
              <><AgentRuntimeSettings /><CrewAdvancedSettings /></>
            ) : tab === 'music' ? (
              <MusicSettingsSection />
            ) : visibleTab === 'general' ? (
              <GeneralSettings />
            ) : (
              <AboutSection onClose={onClose} />
            )}
        </SettingsFrame>
      </div>
    </Portal>
  )
}
