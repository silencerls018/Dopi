import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('AgentWorkBanner', () => {
  it('keeps status labels out of browser text selection', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/workbench/kanban/AgentWorkBanner.tsx'), 'utf8')
    expect(source).toContain("'relative select-none'")
  })

  it('keeps the stop action directly visible for every active controllable role', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/workbench/kanban/AgentWorkBanner.tsx'), 'utf8')
    expect(source).toContain("const hasActiveWork = Boolean(activeTask) || item.status === 'working' || item.activity === 'a2a'")
    expect(source).toContain('{hasActiveWork && item.botCanStop !== false ? (')
    expect(source.indexOf('{hasActiveWork && item.botCanStop !== false ? (')).toBeLessThan(source.indexOf('{expanded === item.assignee ? ('))
  })
})
