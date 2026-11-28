import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { usesMagneticConnectionHandles } from './generationNodeKinds'

describe('magnetic connection handle eligibility', () => {
  it('gives text and audio the same large selected-state handles as images', () => {
    expect(usesMagneticConnectionHandles('text')).toBe(true)
    expect(usesMagneticConnectionHandles('audio')).toBe(true)
    expect(usesMagneticConnectionHandles('video')).toBe(true)
    expect(usesMagneticConnectionHandles('image')).toBe(true)
    expect(usesMagneticConnectionHandles('asset')).toBe(true)
  })

  it('keeps panorama on its dedicated interaction surface', () => {
    expect(usesMagneticConnectionHandles('panorama')).toBe(false)
  })

  it('reads the existing connection preference instead of owning another color setting', () => {
    const source = fs.readFileSync(new URL('../nodes/NodeConnectionHandles.tsx', import.meta.url), 'utf8')
    expect(source).toContain('useConnectionHighlightColor()')
    expect(source).toContain('connectionHighlightColorValue')
    expect(source).toContain('--magnetic-connection-color')
  })
})
