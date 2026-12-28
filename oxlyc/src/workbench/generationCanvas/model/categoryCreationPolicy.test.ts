import { describe, expect, it } from 'vitest'
import { categoryAllowsCreation, categoryCreationKinds, categoryDefaultCreationKind, categoryUploadAccept } from './categoryCreationPolicy'

describe('built-in category creation restrictions', () => {
  it('allows only audio in the audio group, including its empty-state default', () => {
    expect(categoryCreationKinds('audio')).toEqual(['audio'])
    expect(categoryDefaultCreationKind('audio')).toBe('audio')
    for (const kind of ['image', 'video', 'text', 'character', 'scene', 'prop', 'whiteboard', 'panorama', 'scene3d', 'model3d', 'cthink', null]) {
      expect(categoryAllowsCreation('audio', kind), String(kind)).toBe(false)
    }
    expect(categoryAllowsCreation('audio', 'audio')).toBe(true)
    expect(categoryUploadAccept('audio')).toContain('audio/*')
    expect(categoryUploadAccept('audio')).toContain('.m4a')
    expect(categoryUploadAccept('audio')).not.toMatch(/image|video|\.png|\.mp4/)
  })

  it.each(['cast', 'scene', 'prop'])('%s allows image and whiteboard only', (category) => {
    expect(categoryCreationKinds(category)).toEqual(['image', 'whiteboard'])
    for (const kind of ['image', 'whiteboard']) expect(categoryAllowsCreation(category, kind)).toBe(true)
    for (const kind of ['audio', 'video', 'text', 'cthink', 'panorama', 'model3d', 'scene3d', null]) expect(categoryAllowsCreation(category, kind)).toBe(false)
    expect(categoryDefaultCreationKind(category)).toBe('image')
    expect(categoryUploadAccept(category)).toContain('image/*')
    expect(categoryUploadAccept(category)).not.toMatch(/audio|video|\.wav|\.mp4/)
  })

  it.each(['shots', 'cat-6', '声音', undefined])('keeps the full canvas for %s without matching custom names', (category) => {
    expect(categoryCreationKinds(category)).toBeUndefined()
    for (const kind of ['panorama', 'model3d']) expect(categoryAllowsCreation(category, kind)).toBe(false)
    for (const kind of ['image', 'video', 'audio', 'text', 'cthink', 'whiteboard', 'comfyui', 'scene3d']) {
      expect(categoryAllowsCreation(category, kind)).toBe(true)
    }
    for (const kind of ['image', 'video', 'audio']) expect(categoryUploadAccept(category)).toContain(`${kind}/*`)
  })
})
