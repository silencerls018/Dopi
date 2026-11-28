import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (relative: string): string => fs.readFileSync(new URL(relative, import.meta.url), 'utf8')

describe('model catalog settings integration', () => {
  it('embeds the model catalog lazily in the dedicated API section', () => {
    const section = read('./ModelApiSettingsSection.tsx')
    expect(section).toContain("import('../../ui/onboarding/OnboardingDrawer')")
    expect(section).toContain('<ModelCatalog includeLibtv={false} presentation="settings" />')
    expect(section).not.toContain('onOpenModelCatalog')
  })

  it('keeps Hermes updates on the verified oxlyc updater with visible progress', () => {
    const section = read('./AgentRuntimeSettings.tsx')
    expect(section).toContain('agentRuntime?.checkUpdate')
    expect(section).toContain('check(updateChannel)')
    expect(section).toContain('agentRuntime?.installUpdate')
    expect(section).toContain("<AgentRuntimeUpdateChannel")
    expect(read('./AgentRuntimeSettingsCard.tsx')).toContain("(['stable', 'latest'] as const)")
    expect(section).toContain("oxlyc:hermes-update-channel")
    expect(section).toContain('value={runtimeUpdate.percent}')
    expect(section).toContain('color="blue"')
    expect(section).toContain('animated={updateBusy}')
    expect(section).toContain('{Math.round(runtimeUpdate.percent)}%')
    expect(section).toContain("t('settings.ai.runtime.update.check')")
    expect(section).toContain("t('settings.ai.runtime.update.now')")
    expect(section).not.toContain('useUpdater')
  })

  it('routes model entry points to the API settings tab without the old floating shell', () => {
    const app = read('../OxlycStudioApp.tsx')
    expect(app).toContain("openSettings('models')")
    expect(app).not.toContain("onOpenModelCatalog={() => openSettings('ai')}")
    expect(app).toContain("window.addEventListener('oxlyc-open-model-catalog', handleOpenModelSettings)")
    expect(app).not.toContain('OnboardingFloatingPanel')
    expect(app).not.toContain('modelCatalogOpened')
  })

  it('allows callers to open Settings directly on a requested tab', () => {
    const dialog = read('./SettingsDialog.tsx')
    expect(dialog).toContain("initialTab = 'file'")
    expect(dialog).toContain('React.useState<SettingsTab>(initialTab)')
  })
})
