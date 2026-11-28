import { describe, expect, it } from 'vitest'
import { cthinkLoraChoices } from './cthinkLoraChoices'

describe('LoRA cover ordering', () => {
  it('moves covers from later pages to the front before paginating, preserving native order within groups', () => {
    const names = Array.from({ length: 90 }, (_, i) => `lora-${i}.safetensors`)
    const details = {
      [names[85]]: { name: names[85], available: true, hasPreview: true },
      [names[30]]: { name: names[30], available: true, hasPreview: true },
    }
    const sorted = cthinkLoraChoices(['None', ...names, names[85]], details)
    expect(sorted.slice(0, 4)).toEqual([names[30], names[85], names[0], names[1]])
    expect(sorted).toHaveLength(90)
  })
  it('supports saved previews and searches names from the full cover index', () => {
    const details = {
      ink: { name: 'ink', available: true, displayName: '水墨人物', preview: 'data:image/png;base64,test' },
    }
    expect(cthinkLoraChoices(['plain', 'ink'], details)).toEqual(['ink', 'plain'])
    expect(cthinkLoraChoices(['plain', 'ink'], details, ' 水墨 ')).toEqual(['ink'])
  })
})
