import { expect, it } from 'vitest'
import type { DynamicModelControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { referenceAspectPatch } from './referenceAspect'

function picker(key: string, ...values: string[]): DynamicModelControl {
  return { key, label: key, type: 'select', binding: 'parameter', options: values.map(value => ({ value, label: value })) }
}

it('matches the source dimensions with the available ratio keys even when the file has rounding error', () => {
  const controls = [picker('resolution', '2K', '4K'), picker('ratio', '16:9', '1:1', '3:4', '9:16')]
  expect(referenceAspectPatch(controls, 1152 / 2048, {})).toMatchObject({ ratio: '9:16' })
  expect(referenceAspectPatch(controls, 1920 / 1088, {})).toMatchObject({ ratio: '16:9' })
  expect(referenceAspectPatch(controls, 0.8, {})).toMatchObject({ ratio: '3:4' })
  expect(referenceAspectPatch(controls, 1, {})).toMatchObject({ ratio: '1:1' })
})

it('sends the declared model option value, not the displayed label', () => {
  const ratio: DynamicModelControl = { ...picker('native_aspect_ratio'), options: [
    { value: 'tall', label: '9:16' }, { value: 'wide', label: '16:9' },
  ] }
  expect(referenceAspectPatch([ratio], 9 / 16, {})).toMatchObject({ native_aspect_ratio: 'tall' })
  const names = picker('image_size', 'portrait_4_3', 'landscape_4_3', 'square_hd')
  expect(referenceAspectPatch([names], 4 / 3, {})).toMatchObject({ image_size: 'landscape_4_3' })
  const box = picker('size', '1024x1024', '1536x1024', '2048×2048')
  expect(referenceAspectPatch([box], 1, { size: '2048×2048' })).toMatchObject({ size: '2048×2048' })
})

it('never synthesizes an option or changes resolution, count or unsupported controls', () => {
  const controls = [picker('image_size', '1K', '2K'), picker('resolution', '720p', '1080p'),
    picker('aspect_ratio', 'auto', 'adaptive'), picker('count', '1', '4')]
  expect(referenceAspectPatch(controls, 1.5, {})).toEqual({})
  for (const ratio of [NaN, Infinity, 0, -1]) expect(referenceAspectPatch([picker('ratio', '3:4')], ratio, {})).toEqual({})
})
