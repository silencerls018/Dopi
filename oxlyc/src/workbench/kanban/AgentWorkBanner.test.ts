import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  parsePromptExportContractError,
  summarizePromptExports,
  type PromptExportStatusItem,
} from './promptExportStatusView'

function item(state: PromptExportStatusItem['state'], taskId: string): PromptExportStatusItem {
  return {
    boardId: 'default',
    taskId,
    projectId: 'project-1',
    state,
    destinations: {
      project: { path: null, state },
      desktop: { path: null, state },
    },
    attempts: 0,
    updatedAt: 1,
  }
}

describe('AgentWorkBanner prompt export status', () => {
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

  it('prioritizes validation blocks, then retries, and never reports a mixed set as saved', () => {
    expect(summarizePromptExports([item('saved', 'a'), item('retrying', 'b')])).toEqual({
      state: 'retrying',
      count: 1,
    })
    expect(summarizePromptExports([item('saved', 'a'), item('retrying', 'b'), item('blocked', 'c')])).toEqual({
      state: 'blocked',
      count: 1,
    })
    expect(summarizePromptExports([item('saved', 'a'), item('saved', 'b')])).toEqual({
      state: 'saved',
      count: 2,
    })
  })

  it('renders both ledger destination states and their actual paths in the existing banner details', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/workbench/kanban/AgentWorkBanner.tsx'), 'utf8')
    expect(source).toContain('promptExport.destinations[kind]')
    expect(source).toContain('destination.path ?? t(')
    expect(source).toContain('agentBanner.promptExport.destination.${kind}')
    expect(source).toContain('agentBanner.promptExport.state.${destination.state}')
  })

  it('preserves contract issue codes, paths, task ids, and the omitted count for renderer localization', () => {
    const encoded = `crew-contract/v1:${JSON.stringify({
      issues: [{
        code: 'handoff_status',
        path: 'parent.result.status',
        taskId: 't_camera',
        category: 'content',
        expected: 'status 必须是 complete',
        actual: 'needs_director_decision',
        repairScope: ['parent.result.status'],
        autoRework: true,
      }],
      total: 3,
    })}`
    expect(parsePromptExportContractError(encoded)).toEqual({
      issues: [{
        code: 'handoff_status',
        path: 'parent.result.status',
        taskId: 't_camera',
        category: 'content',
        expected: 'status 必须是 complete',
        actual: 'needs_director_decision',
        repairScope: ['parent.result.status'],
        autoRework: true,
      }],
      total: 3,
    })
    expect(parsePromptExportContractError('plain filesystem error')).toBeNull()
  })
})
