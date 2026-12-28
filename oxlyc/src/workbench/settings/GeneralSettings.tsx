import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { SettingsGroup } from './SettingsGroup'
import { AuthorContactButton } from '../../ui/support/AuthorContactButton'
import { InterfaceScalePicker } from './InterfaceScalePicker'
import { getAppLocale, setAppLocale, SUPPORTED_LOCALES, type AppLocale } from '../../i18n'
import { ScreenshotHotkeySection } from './ScreenshotHotkeySection'
import { PreviewCacheSection } from './PreviewCacheSection'
import { GpuAccelerationSection } from './GpuAccelerationSection'
import { CanvasPetSection } from './CanvasPetSection'
import { CanvasThemePicker } from '../generationCanvas/components/CanvasThemePicker'
import { WorkAnimationSection } from './WorkAnimationSection'
import { SelectionFocusSection } from './SelectionFocusSection'
import { ConnectionHighlightSection } from './ConnectionHighlightSection'
import { CanvasCursorSection } from './CanvasCursorSection'
import { NotificationSettingsSection } from './NotificationSettingsSection'
import { PromptTextColorSection } from './PromptTextColorSection'
import { VideoPromptSectionsSection } from './VideoPromptSectionsSection'
import { CreationPresetsSection } from './CreationPresetsSection'

// 语言用「母语名」直读，不随界面语言翻译——换语言时两个名字都稳定可认（沿用 PR#50 的判断）。
const LOCALE_LABEL_KEY: Record<AppLocale, string> = { 'zh-CN': 'common.chinese', en: 'common.english' }

export default function GeneralSettings(): React.JSX.Element {
  const { t } = useTranslation()
  const locale = getAppLocale()
  const [failedLanguage, setFailedLanguage] = React.useState<AppLocale | null>(null)
  function selectLanguage(option: AppLocale) {
    setFailedLanguage(null)
    void setAppLocale(option).catch((error) => {
      console.error('Failed to switch language', option, error)
      setFailedLanguage(option)
    })
  }
  return (
    <div className="general-settings">
      <InterfaceScalePicker />
      <div className="settings-group mb-6 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-5">
        <CreationPresetsSection />
        <VideoPromptSectionsSection />
      </div>
      <SettingsGroup title={t('settings.design.general.controls')}>
        <ScreenshotHotkeySection />
      </SettingsGroup>
      <NotificationSettingsSection />
      <PreviewCacheSection />
      <SettingsGroup title={t('settings.design.general.canvas')}>
        <CanvasThemePicker />
        <CanvasPetSection />
        <GpuAccelerationSection />
        <WorkAnimationSection />
        <SelectionFocusSection />
        <AuthorContactButton place="general" />
        <ConnectionHighlightSection />
        <PromptTextColorSection />
        <CanvasCursorSection />
      </SettingsGroup>
      <SettingsGroup title={t('common.language')}>
        <div className="flex flex-wrap gap-1.5">
          {SUPPORTED_LOCALES.map((option) => (
            <button
              key={option}
              type="button"
              data-settings-locale={option}
              aria-pressed={option === locale}
              onClick={() => selectLanguage(option)}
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
        {failedLanguage && <span role="alert">{t('errors.chunkFailed', { label: t(LOCALE_LABEL_KEY[failedLanguage]) })}</span>}
      </SettingsGroup>
    </div>
  )
}
