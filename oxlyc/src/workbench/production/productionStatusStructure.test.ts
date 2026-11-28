import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const panel = fs.readFileSync(path.join(process.cwd(), 'src/workbench/production/ProductionStatusPanel.tsx'), 'utf8')
const assistant = fs.readFileSync(path.join(process.cwd(), 'src/workbench/generationCanvas/components/CanvasAssistantPanel.tsx'), 'utf8')
const bridge = fs.readFileSync(path.join(process.cwd(), 'src/workbench/production/CanvasAssistantProductionStatus.tsx'), 'utf8')

describe('production status panel structure', () => {
  it('renders one status, one preview, one primary action, and one details disclosure', () => {
    expect((panel.match(/data-production-status-title/g) ?? []).length).toBe(1)
    expect((panel.match(/data-production-preview/g) ?? []).length).toBe(1)
    expect((panel.match(/data-production-primary-action/g) ?? []).length).toBe(1)
    expect(panel).toContain('<ProductionDetails')
  })

  it('does not fabricate progress and sits before assistant chat history', () => {
    expect(panel).toContain("typeof view.percent === 'number'")
    expect(panel).not.toContain('?? 0')
    const status = assistant.indexOf('<CanvasAssistantProductionStatus')
    const history = assistant.indexOf('{visibleMessages.map(')
    expect(status).toBeGreaterThan(-1)
    expect(history).toBeGreaterThan(status)
    expect(bridge).toContain('useProductionStatus(projectId)')
    expect(bridge).toContain('<ProductionStatusPanel projectId={projectId} view={view} onPrimaryAction={onPrimaryAction}')
  })
})
