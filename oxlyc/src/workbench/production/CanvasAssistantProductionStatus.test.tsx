import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import type { ProductionRunView } from './productionRunView'
import { CanvasAssistantProductionStatus } from './CanvasAssistantProductionStatus'

const f = vi.hoisted(() => ({ projectId: 'project', run: null as Pick<ProductionRun, 'projectId' | 'status'> | null,
  action: vi.fn(), requestedProject: vi.fn(), panel: vi.fn() }))
vi.mock('./useProductionStatus', () => ({ useProductionStatus: (projectId: string) => {
  f.requestedProject(projectId)
  return { production: { projectId: f.projectId, run: f.run }, view: f.run ? { titleKey: 'approval' } : null, onPrimaryAction: f.action }
} }))
vi.mock('./ProductionStatusPanel', () => ({ ProductionStatusPanel: (props: { projectId: string; view: ProductionRunView; onPrimaryAction: (action: string) => void }) => {
  f.panel(props)
  return React.createElement('section', { 'data-project': props.projectId }, 'production status')
} }))
beforeEach(() => { f.projectId = 'project'; f.run = null; vi.clearAllMocks() })
describe('canvas assistant production status visibility', () => {
  it('shows no status or placeholder for a project with no active run', () => {
    expect(renderToStaticMarkup(<CanvasAssistantProductionStatus projectId="project" />)).toBe('')
    expect(f.requestedProject).toHaveBeenCalledWith('project')
    expect(f.panel).not.toHaveBeenCalled()
  })
  it.each(['completed', 'cancelled'] as const)('keeps a historical %s run out of the current chat', status => {
    f.run = { projectId: 'project', status }
    expect(renderToStaticMarkup(<CanvasAssistantProductionStatus projectId="project" />)).toBe('')
  })
  it('never flashes another project while its first load is pending', () => {
    f.run = { projectId: 'project', status: 'running' }
    expect(renderToStaticMarkup(<CanvasAssistantProductionStatus projectId="other-project" />)).toBe('')
    f.projectId = 'other-project'
    expect(renderToStaticMarkup(<CanvasAssistantProductionStatus projectId="other-project" />)).toBe('')
    expect(f.panel).not.toHaveBeenCalled()
  })
  it('preserves the existing gate and reconciliation action handler on active runs', async () => {
    f.run = { projectId: 'project', status: 'running' }
    expect(renderToStaticMarkup(<CanvasAssistantProductionStatus projectId="project" />)).toContain('production status')
    const props = f.panel.mock.calls[0][0]
    await props.onPrimaryAction('open-gate')
    await props.onPrimaryAction('reconcile')
    expect(f.action.mock.calls).toEqual([['open-gate'], ['reconcile']])
  })
})
