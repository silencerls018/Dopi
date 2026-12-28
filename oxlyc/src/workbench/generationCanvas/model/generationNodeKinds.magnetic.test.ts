import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import {
  getGenerationNodeDefaultTitle,
  getGenerationNodeDefinition,
  getGenerationNodePromptPlaceholder,
  usesMagneticConnectionHandles,
} from './generationNodeKinds'

describe('magnetic connection handle eligibility', () => {
  it('gives text and audio the same large selected-state handles as images', () => {
    expect(usesMagneticConnectionHandles('text')).toBe(true)
    expect(usesMagneticConnectionHandles('audio')).toBe(true)
    expect(usesMagneticConnectionHandles('video')).toBe(true)
    expect(usesMagneticConnectionHandles('image')).toBe(true)
    expect(usesMagneticConnectionHandles('asset')).toBe(true)
  })

  it('lets existing panorama images act as ordinary image references', () => {
    expect(usesMagneticConnectionHandles('panorama')).toBe(true)
    expect(usesMagneticConnectionHandles('model3d')).toBe(false)
  })

  it.each(['panorama', 'model3d'] as const)('keeps %s records readable without offering creation or generation', kind => {
    const definition = getGenerationNodeDefinition(kind)
    expect(definition.quickAdd).toBe(false)
    expect(definition.executionKind).toBeUndefined()
    expect(getGenerationNodeDefaultTitle(kind)).toBe(getGenerationNodeDefaultTitle('asset'))
    expect(getGenerationNodePromptPlaceholder(kind)).toBe(getGenerationNodePromptPlaceholder('asset'))
  })

  it('reads the existing connection preference instead of owning another color setting', () => {
    const source = fs.readFileSync(new URL('../nodes/NodeConnectionHandles.tsx', import.meta.url), 'utf8')
    expect(source).toContain('useConnectionHighlightColor()')
    expect(source).toContain('connectionHighlightColorValue')
    expect(source).toContain('--magnetic-connection-color')
  })
})
