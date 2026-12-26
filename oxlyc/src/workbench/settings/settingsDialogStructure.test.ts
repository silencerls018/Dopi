import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const settingsSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/SettingsDialog.tsx'), 'utf8')
const creationPresetsSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/CreationPresetsSection.tsx'), 'utf8')
const roleManagementSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/settings/RoleManagementSection.tsx'), 'utf8')
const designFormsSource = fs.readFileSync(path.join(process.cwd(), 'src/design/forms.tsx'), 'utf8')
const globalStylesSource = fs.readFileSync(path.join(process.cwd(), 'src/styles/index.css'), 'utf8')
const taskCenterSource = fs.readFileSync(path.join(process.cwd(), 'src/workbench/taskCenter/TaskCenterPanel.tsx'), 'utf8')

describe('settings dialog structure', () => {
  it('keeps core settings grouped and places the two prompt editors next to video prompts in General', () => {
    for (const id of ["'file'", "'ai'", "'general'", "'about'"]) {
      expect(settingsSource).toContain(`id: ${id}`)
    }
    expect(settingsSource).toContain('<AiModelsSection')
    expect(settingsSource).toContain('<NotificationSettingsSection')
    expect(settingsSource).not.toContain("id: 'presets'")
    expect(settingsSource).toMatch(/visibleTab === 'general'[\s\S]*?<CreationPresetsSection \/>\s*<VideoPromptSectionsSection \/>/)
    expect(creationPresetsSource).toContain('<DesignModal')
    expect(settingsSource).not.toContain('CrewAcceptanceSection')
    expect(settingsSource).toContain("'roles'")
    expect(creationPresetsSource).toContain('preset="characterTurnaround"')
    expect(creationPresetsSource).toContain('preset="sceneTurnaround"')
    expect(creationPresetsSource).toContain('DEFAULT_SCENE_TURNAROUND_PROMPT')
  })

  it('keeps notification policy in settings instead of duplicating it in task center', () => {
    expect(taskCenterSource).not.toContain('PrefToggle')
    expect(taskCenterSource).not.toContain('writeTaskCenterPrefs')
    expect(settingsSource).toContain('<NotificationSettingsSection')
    expect(settingsSource).not.toContain('automationPolicy')
  })

  it('uses the shared settings switch for Hermes Wiki without a hand-positioned thumb', () => {
    expect(roleManagementSource).toContain('<DesignSwitch')
    expect(roleManagementSource).toContain('checked={files.wikiReadEnabled}')
    expect(roleManagementSource).toContain('border-oxlyc-accent bg-oxlyc-accent-soft')
    expect(roleManagementSource).toContain('settings.roles.hermesWikiEnabled')
    expect(roleManagementSource).toContain('const wikiReadEnabled = event.currentTarget.checked')
    expect(roleManagementSource).toContain('setFiles((value) => ({ ...value, wikiReadEnabled }))')
    expect(roleManagementSource).not.toContain('setFiles((value) => ({ ...value, wikiReadEnabled: event.currentTarget.checked }))')
    expect(roleManagementSource).not.toContain("files.wikiReadEnabled ? 'translate-x-5'")
  })

  it('gives every shared settings switch a prominent checked state', () => {
    expect(designFormsSource).toContain("color = 'var(--oxlyc-accent)'")
    expect(designFormsSource).toContain("size = 'md'")
    expect(designFormsSource).toContain("onLabel = '✓'")
    expect(globalStylesSource).toContain('.tc-design-switch .mantine-Switch-input:checked + .mantine-Switch-track')
    expect(globalStylesSource).toContain('box-shadow: 0 0 0 2px var(--oxlyc-accent-soft)')
  })
})
