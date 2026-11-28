import { describe, expect, it } from 'vitest'
import { archetypeFromLibtvSchema } from './libtvSchema'
import { LIBTV_IMAGE_ARCHETYPES } from './libtvImage'
import { buildDynamicControls, initialPatchForControls } from '../../workbench/generationCanvas/nodes/controls/parameterControlModel'
import { mapLibtvParamsToSchema } from '../../../electron/catalog/libtvCli'

// Official mj-v8.2 schema fields verified through libtv model on 2026-10-15.
const schema = { modelKey: 'mj-v8.2', modality: 'image', properties: {
  personalisation: { displayName: '个性化风格', component: 'input', default: '', placeholder: '请输入你的个性化风格P值', originalField: 'personalisation' },
  stylize: { component: 'slider', min: 0, max: 1000, step: 50, default: 100 },
  modeType: { items: { image2image: [0, 6] } },
}, config: { settings: [], advancedSettings: ['personalisation', 'stylize'], generateTypes: { text: 67, image: 67 } } }

describe('LibTV P code from discovery to generation', () => {
  it('keeps the official text field visible and preserves authored codes in both image modes', () => {
    const synced = archetypeFromLibtvSchema('mj-v8.2', schema)!
    for (const mode of synced.modes) {
      const controls = buildDynamicControls({ parameterControls: mode.params, imageCatalogConfig: null, videoCatalogConfig: null, isImageLike: true, isVideoLike: false })
      expect(controls.find(p => p.key === 'personalisation')).toMatchObject({ type: 'text', placeholder: schema.properties.personalisation.placeholder })
      expect(initialPatchForControls(controls, { personalisation: 'fixture-profile' })).toHaveProperty('personalisation', 'fixture-profile')
      expect(mode.params.find(p => p.key === 'stylize')).toMatchObject({ step: 50 })
    }
    expect(mapLibtvParamsToSchema({ personalisation: 'fixture-profile' }, schema, 'image')).toEqual({ advancedSettings: { personalisation: 'fixture-profile' } })
  })
  it('also exposes P before a schema sync, for every supported Style Image archetype', () => {
    const models = LIBTV_IMAGE_ARCHETYPES.filter(model => model.id.startsWith('libtv-style-image'))
    expect(models).toHaveLength(4)
    for (const model of models) {
      const controls = buildDynamicControls({ parameterControls: model.modes[0].params, imageCatalogConfig: null, videoCatalogConfig: null, isImageLike: true, isVideoLike: false })
      expect(controls.some(control => control.key === 'personalisation')).toBe(true)
    }
  })
})
