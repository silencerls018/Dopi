import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveNodeVisualTagMenuTargetIds } from './nodeVisualTagMenuTargets'

const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('NodeVisualTagMenu target resolution', () => {
  it('targets the complete multi-selection when opening from a selected node', () => {
    expect(resolveNodeVisualTagMenuTargetIds({
      nodeId: 'a',
      nodes,
      selectedNodeIds: ['a', 'b'],
    })).toEqual(['a', 'b'])
  })

  it('targets only an unselected node even when another multi-selection exists', () => {
    expect(resolveNodeVisualTagMenuTargetIds({
      nodeId: 'c',
      nodes,
      selectedNodeIds: ['a', 'b'],
    })).toEqual(['c'])
  })

  it('honors explicit selection-toolbar targets while removing duplicates and stale ids', () => {
    expect(resolveNodeVisualTagMenuTargetIds({
      nodeIds: ['b', 'a', 'b', 'deleted'],
      nodes,
      selectedNodeIds: ['c'],
    })).toEqual(['b', 'a'])
  })

  it('does not subscribe every mounted node menu to the complete canvas document', () => {
    const source = fs.readFileSync(new URL('./NodeVisualTagMenu.tsx', import.meta.url), 'utf8')

    expect(source).not.toContain('useGenerationCanvasStore((state) => state.nodes)')
    expect(source).not.toContain('useGenerationCanvasStore((state) => state.selectedNodeIds)')
    expect(source).toContain('useGenerationCanvasStore.getState()')
  })

  it('renders above the fullscreen media preview layer', () => {
    const source = fs.readFileSync(new URL('./NodeVisualTagMenu.tsx', import.meta.url), 'utf8')
    expect(source).toContain('z-[10030]')
  })

  it('closes from the capture phase when another node stops pointerdown propagation', () => {
    const source = fs.readFileSync(new URL('./NodeVisualTagMenu.tsx', import.meta.url), 'utf8')
    expect(source).toContain("window.addEventListener('pointerdown', closeOnOutsidePointerDown, true)")
    expect(source).toContain("window.removeEventListener('pointerdown', closeOnOutsidePointerDown, true)")
    expect(source).toContain('data-node-visual-tag-menu="true"')
    expect(source).toContain("target.closest('[data-node-visual-tag-menu=\"true\"]')")
  })
})
