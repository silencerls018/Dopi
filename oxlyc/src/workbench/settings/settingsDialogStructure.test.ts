import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const settingsSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/SettingsDialog.tsx'), 'utf8')
const generalSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/GeneralSettings.tsx'), 'utf8')
const creationPresetsSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/CreationPresetsSection.tsx'), 'utf8')
const projectApisSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/ProjectRoleApis.tsx'), 'utf8')
const advancedSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/CrewAdvancedSettings.tsx'), 'utf8')
const designFormsSource = fs.readFileSync(path.join(process.cwd(), 'src/design/forms.tsx'), 'utf8')
const globalStylesSource = fs.readFileSync(path.join(process.cwd(), 'src/styles/index.css'), 'utf8')
const taskCenterSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/taskCenter/TaskCenterPanel.tsx'), 'utf8')

describe('settings dialog structure', () => {
  it('keeps core settings grouped and places the two prompt editors next to video prompts in General', () => {
    for (const id of ["'file'", "'ai'", "'general'", "'about'"]) {
      expect(settingsSource).toContain(`id: ${id}`)
    }
    expect(settingsSource).toContain('<AiModelsSection')
    expect(generalSource).toContain('<NotificationSettingsSection')
    expect(settingsSource).not.toContain("id: 'presets'")
    expect(settingsSource).toMatch(/visibleTab === 'general'[\s\S]*?<GeneralSettings \/>/)
    expect(generalSource).toMatch(/<CreationPresetsSection \/>\s*<VideoPromptSectionsSection \/>/)
    expect(creationPresetsSource).toContain('<DesignModal')
    expect(settingsSource).not.toContain('CrewAcceptanceSection')
    expect(creationPresetsSource).toContain('preset="characterTurnaround"')
    expect(creationPresetsSource).toContain('preset="sceneTurnaround"')
    expect(creationPresetsSource).toContain('DEFAULT_SCENE_TURNAROUND_PROMPT')
  })

  it('keeps notification policy in settings instead of duplicating it in task center', () => {
    expect(taskCenterSource).not.toContain('PrefToggle')
    expect(taskCenterSource).not.toContain('writeTaskCenterPrefs')
    expect(generalSource).toContain('<NotificationSettingsSection')
    expect(settingsSource).not.toContain('automationPolicy')
  })

  it('redirects old role links to project connections without loading a second BOT editor', () => {
    expect(settingsSource).not.toContain("id: 'roles'")
    expect(settingsSource).toContain("openProjectApis={tab === 'roles'}")
    expect(projectApisSource).toContain('getApiSettings')
    expect(projectApisSource).not.toMatch(/nativeSkills|wikiReadEnabled|\bsoul\b|\bskills\b|restoreDefaults/)
  })

  it('keeps collaboration, templates and relevant Wiki controls under runtime settings', () => {
    expect(settingsSource).toMatch(/<AgentRuntimeSettings \/>\s*<CrewAdvancedSettings \/>/)
    expect(advancedSource).toContain('<CrewCollaborationSection')
    expect(advancedSource).toContain('restoreDefaults')
    expect(advancedSource).toContain('role.wikiHasContent || role.wikiReadEnabled')
    expect(advancedSource).toContain('<DesignSwitch')
    expect(advancedSource).toContain('checked={role.wikiReadEnabled}')
    expect(advancedSource).toContain('saveSettings(projectId, role.id, { wikiReadEnabled })')
  })

  it('gives every shared settings switch a prominent checked state', () => {
    expect(designFormsSource).toContain("color = 'var(--oxlyc-accent)'")
    expect(designFormsSource).toContain("size = 'md'")
    expect(designFormsSource).toContain("onLabel = '✓'")
    expect(globalStylesSource).toContain('.tc-design-switch .mantine-Switch-input:checked + .mantine-Switch-track')
    expect(globalStylesSource).toContain('box-shadow: 0 0 0 2px var(--oxlyc-accent-soft)')
  })
})
