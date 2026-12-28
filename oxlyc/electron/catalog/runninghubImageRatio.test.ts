import { describe, expect, it } from 'vitest'
import { buildProfileHttpRequest } from './profileHttpRequest'
import { isRunningHubSeedreamEndpoint, RUNNINGHUB_IMAGE_CURATED_MAPPINGS } from './runninghubImages'
import { compileRunningHubEndpoint } from './runninghubSchema'
import type { HttpOperation, Model, ProfileKind } from './types'

const model: Model = { vendorKey: 'runninghub', modelKey: 'seedream-v4.5', enabled: true, kind: 'image', labelZh: 'Seedream' }
const vendor = { key: 'runninghub', name: 'RunningHub', enabled: true, baseUrlHint: 'https://example.invalid' }
const prompt = '原始提示词'
const imageUrls = ['https://example.invalid/reference.png']
const rows = RUNNINGHUB_IMAGE_CURATED_MAPPINGS.filter(m => m.modelKey === model.modelKey)

function render(operation: HttpOperation, kind: ProfileKind, extras: Record<string, unknown>, key = vendor.key) {
  const request = { kind, prompt, extras }
  return buildProfileHttpRequest({ vendor: { ...vendor, key }, model, apiKey: '', request, operation }).body
}

describe.each(rows)('RunningHub stored $taskKind template', ({ create, taskKind }) => {
  const edit = taskKind === 'image_edit'
  const base = { prompt, ...(edit && { imageUrls }) }
  const stored = structuredClone(create)
  const endpoint = create.path.slice(1)
  const synced = compileRunningHubEndpoint({ endpoint, output_type: 'image', params: [
    { fieldKey: 'prompt', type: 'STRING', required: true },
    { fieldKey: 'resolution', type: 'LIST', options: [{ value: '2k' }, { value: '4k' }] },
    { fieldKey: 'width', type: 'INT' }, { fieldKey: 'height', type: 'INT' },
    { fieldKey: 'watermark', type: 'BOOLEAN' },
    ...(edit ? [{ fieldKey: 'imageUrls', type: 'IMAGE', multipleInputs: true, maxInputNum: 4, required: true }] : []),
  ] })!.create

  it.each([
    ['1:2', '2k', 1456, 2912],
    ['9:21', '2K', 1344, 3136],
    ['1:2', '4K', 2896, 5792],
    ['9:21', '4k', 2640, 6160],
  ])('preserves %s at %s and omits the overriding tier', (aspect_ratio, resolution, width, height) => {
    const input = { aspect_ratio, resolution, imageUrls, watermark: false }
    expect(isRunningHubSeedreamEndpoint(endpoint)).toBe(true)
    expect(render(stored, taskKind, input)).toEqual({ ...base, width, height })
    expect(render(synced, taskKind, input)).toEqual({ ...base, width, height, watermark: false })
    expect(stored).toEqual(create)
    expect(input).toEqual({ aspect_ratio, resolution, imageUrls, watermark: false })
  })

  it('preserves unselected, existing and custom templates', () => {
    const input = { resolution: '4k', imageUrls }
    const original = { ...base, resolution: '4k' }
    for (const aspect_ratio of [undefined, '', '16:9', '6:11']) {
      expect(render(stored, taskKind, { ...input, aspect_ratio })).toEqual(original)
    }
    const ratio = { ...input, aspect_ratio: '1:2' }
    const custom = { ...stored, body: { ...stored.body as object, userField: '{{request.params.aspect_ratio}}' } }
    expect(render(custom, taskKind, ratio)).toEqual({ ...original, userField: '1:2' })
    expect(render(stored, taskKind, ratio, 'other')).toEqual(original)
    expect(render(synced, taskKind, { ...input, width: 100, height: 200 })).toEqual({ ...original, width: 100, height: 200 })
  })
})
