import { describe, expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import type { ModelOption } from '../../../config/models'
import { buildBatchModelAspectPatch, markdownBatchAspectSettings } from './buildBatchModelAspectPatch'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { markdownDurationSetting, markdownResolutionPatch, titleDurationSeconds } from './markdownVideoSettings'
import { resolveRenderedControls } from './nodeModelArchetype'

describe('MD batch model and aspect settings', () => {
  const originalRatios = ['16:9', '9:16', '21:9', '1:1', '4:3', '3:4']
  const portraitModel: ModelOption = {
    value: 'portrait', vendor: 'fixture', label: 'Portrait', meta: { parameterControls: [
      { key: 'ratio', type: 'select', label: '比例', options: [
        { value: '16:9', label: '16:9' }, { value: '1:2', label: '1:2' },
        { value: 'tall', label: '6:11' }, { value: '9:21', label: '9:21' },
      ] },
    ] },
  }

  it('matches portrait labels to the actual image model values and keeps video choices unchanged', () => {
    const { options, value } = markdownBatchAspectSettings('image', portraitModel, '6:11')
    expect(options).toEqual([...originalRatios, '1:2', '6:11', '9:21'])
    expect(value).toBe('6:11')
    const node = createGenerationNode({ id: 'target', kind: 'image' })
    const result = buildBatchModelAspectPatch({ node, nodes: [node], edges: [], modelOptions: [portraitModel],
      value: portraitModel.value, vendor: portraitModel.vendor }, value)
    expect(result?.patch.meta).toMatchObject({ ratio: 'tall', aspect_ratio: '6:11' })
    expect(markdownBatchAspectSettings('video', portraitModel, value)).toEqual({ options: originalRatios, value: '16:9' })
  })

  it('replaces the saved ratio when the newly selected image model lacks that choice', () => {
    const model: ModelOption = { value: 'fixed', label: 'Fixed', meta: { parameterControls: [
      { key: 'aspect_ratio', label: '比例', type: 'select', options: [
        { value: '9:16', label: '9:16' }, { value: '9:21', label: '9:21' },
      ] },
    ] } }
    expect(markdownBatchAspectSettings('image', model, '6:11'))
      .toEqual({ options: [...originalRatios, '1:2', '9:21'], value: '9:16', supported: ['9:16', '1:2', '9:21'] })
  })

  it.each(['ratio', 'size', 'aspect_ratio', 'image_size'])(
    'writes the actual %s control and preserves prompt',
    (key) => {
      const node = { ...createGenerationNode({ id: 'target', kind: 'image' }), prompt: '手动提示词' }
      const option: ModelOption = {
        value: 'custom',
        label: 'Custom',
        vendor: 'vendor-a',
        meta: {
          parameterControls: [
            {
              key,
              label: '比例',
              type: 'select',
              defaultValue: '16:9',
              options: [
                { value: '16:9', label: '16:9' },
                { value: '21:9', label: '21:9' },
              ],
            },
          ],
        },
      }
      const patch = buildBatchModelAspectPatch(
        { node, nodes: [node], edges: [], modelOptions: [option], value: 'custom', vendor: 'vendor-a' },
        '21:9',
      )
      expect(patch?.patch.meta).toMatchObject({
        [key]: '21:9',
        aspect_ratio: '21:9',
        aspect_ratio_user_set: true,
        modelVendor: 'vendor-a',
        imageModel: 'custom',
      })
      expect(patch?.patch.prompt).toBeUndefined()
      expect(node.prompt).toBe('手动提示词')
      expect(
        buildBatchModelAspectPatch(
          { node, nodes: [node], edges: [], modelOptions: [option], value: 'custom', vendor: 'vendor-a' },
          '9:16',
        ),
      ).toBeNull()
    },
  )

  it.each(['21:9', '1:2', '9:21'])('uses the Lib Image archetype ratio %s over a competing catalog default', ratio => {
    const node = createGenerationNode({ id: 'target', kind: 'image' })
    const option: ModelOption = {
      value: 'lib-image-2',
      label: 'Lib Image',
      vendor: 'libtv',
      meta: { archetypeId: 'libtv-lib-image' },
    }
    const patch = buildBatchModelAspectPatch(
      { node, nodes: [node], edges: [], modelOptions: [option], value: option.value, vendor: option.vendor },
      ratio,
    )
    expect(patch?.patch.meta).toMatchObject({ ratio, aspect_ratio: ratio })
  })
})

describe('MD video settings', () => {
  const model = { value: 'star-video2.5', modelKey: 'star-video2.5', vendor: 'libtv', label: 'Seedance 2.5' }

  it.each([
    ['节点 01 · 迷路与身份确认 · 24 秒', '1080p', 24],
    ['节点 02 · ８ｓ', '480p', 8],
    ['节点 03 · 二十四秒', '720p', 24],
    ['Shot 03 (12 seconds)', '720p', 12],
    ['节点 04 · 40秒', '720p', 30],
  ] as const)('sends the chosen settings for %s to the request builder', (title, tier, expected) => {
    const node = { ...createGenerationNode({ id: 'target', kind: 'video' }), title, prompt: '缓慢推进' }
    const result = buildBatchModelAspectPatch({ node, nodes: [node], edges: [], modelOptions: [model], ...model }, '9:16', tier)
    expect(result?.patch.meta).toMatchObject({ resolution: tier, duration: expected })
    const { request } = buildCatalogTaskRequest({ ...node, ...result!.patch })
    expect(request.extras).toMatchObject({ resolution: tier, duration: expected, ratio: '9:16' })
    expect(result?.durationAdjustment).toEqual(expected === 30 ? { requested: 40, applied: 30 } : null)
  })

  it('leaves model defaults for an unmarked title, ignoring numbers in the prompt', () => {
    const node = { ...createGenerationNode({ id: 'target', kind: 'video' }), title: '节点 24', prompt: '24秒' }
    const result = buildBatchModelAspectPatch({ node, nodes: [node], edges: [], modelOptions: [model], ...model }, '16:9')
    expect(result?.patch.meta?.duration).toBeUndefined()
    expect(result?.durationAdjustment).toBeNull()
    expect(titleDurationSeconds('慢动作 24fps')).toBeNull()
  })

  it('matches discrete options by their seconds and resolution labels while retaining wire types', () => {
    const controls = resolveRenderedControls({ value: 'custom', label: 'custom', meta: { parameterControls: [
      { key: 'seconds', label: 'Duration', type: 'select', options: [{ value: 4, label: '4s' }, { value: 8, label: '8s' }] },
      { key: 'quality', label: 'Quality', type: 'select', options: [{ value: 'hd', label: '720P' }] },
    ] } }, {}, false, true)
    expect(markdownDurationSetting(controls, 7)).toEqual({ seconds: 8, patch: { seconds: 8 } })
    expect(markdownResolutionPatch(controls, '720p')).toEqual({ quality: 'hd' })
    expect(markdownResolutionPatch(controls, '1080p')).toBeNull()
  })

  it('uses the same storage fields as catalog-bound node controls', () => {
    const controls = resolveRenderedControls({ value: 'legacy', label: 'Legacy', meta: {
      resolutions: ['480P', '720P'], durs: [{ key: 5, label: '5s' }, { key: 10, label: '10s' }],
    } }, {}, false, true)
    expect(markdownResolutionPatch(controls, '480p')).toEqual({ resolution: '480P', videoResolution: '480P' })
    expect(markdownDurationSetting(controls, 10)?.patch).toEqual({ durationSeconds: 10, videoDuration: 10 })
  })
})
