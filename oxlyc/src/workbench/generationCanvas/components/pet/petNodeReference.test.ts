import { describe, expect, it } from 'vitest'
import { petNodeSelection } from './petNodeReference'

const scope = { projectId: 'film-a', canvasId: 'scene-1' }
const held = { ...scope, nodeId: 'shot-2' }
const canvas = { nodes: [{ id: 'shot-1' }, { id: 'shot-2' }], selectedNodeIds: ['shot-1'] }

describe('pet handoff selection', () => {
  it('pins only the handed node, even if another node becomes selected', () => {
    expect(petNodeSelection(held, scope, canvas)).toEqual(['shot-2'])
    expect(petNodeSelection({ ...held, wireSide: 'right' }, scope, canvas)).toEqual(['shot-2'])
    expect(canvas.selectedNodeIds).toEqual(['shot-1'])
    expect(petNodeSelection(undefined, scope, canvas)).toEqual(['shot-1'])
  })

  it('returns an independent snapshot for a queued turn', () => {
    const selectedNodeIds = ['shot-1']
    const snapshot = petNodeSelection(undefined, scope, { ...canvas, selectedNodeIds })
    selectedNodeIds.push('shot-2')
    expect(snapshot).toEqual(['shot-1'])
  })

  it('never silently retargets stale references or matching IDs on a different canvas', () => {
    expect(petNodeSelection(held, { ...scope, projectId: 'film-b' }, canvas)).toBeNull()
    expect(petNodeSelection(held, { ...scope, canvasId: 'scene-2' }, canvas)).toBeNull()
    expect(petNodeSelection(held, scope, { ...canvas, nodes: [{ id: 'shot-1' }] })).toBeNull()
    expect(petNodeSelection({ ...held, canvasId: '' }, { ...scope, canvasId: '' }, canvas)).toBeNull()
  })
})
