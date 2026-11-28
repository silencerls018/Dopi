import { describe, expect, it } from 'vitest'
import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'
import { buildSimpaiModelProbe, buildSimpaiRunPayload, defaultSimpaiParams } from './simpaiRunPayload'

const base = {
  nodeId: 'node-1', projectId: 'project-1', runId: 'run-1', theme: '',
  params: { prompt: '测试提示词' }, modelOverrides: {}, uploads: {},
}

describe('SimpAI run payload compatibility', () => {
  it('probes the actual selected model and LoRA overrides without losing preset requirements', () => {
    const preset: SimpaiPreset = { name: 'test', model_list: [['loras', 'ink.safetensors']], models_config: { base_model: 'base.safetensors' } }
    const overrides = { loras: [{ model: 'ink.safetensors', enabled: false, weight: 0.7 }] }
    const probe = buildSimpaiModelProbe(preset, '', overrides)
    expect(probe.models_config).toMatchObject({ mode: 'custom', defaults: preset.models_config, overrides })
    expect(probe.model_requirements).toMatchObject({ model_list: preset.model_list })
    expect(buildSimpaiModelProbe(preset).models_config).toMatchObject({ mode: 'preset_default', overrides: {} })
  })
  it('serializes a non-scene preset through the native classic contract', () => {
    const preset: SimpaiPreset = {
      name: 'Flux2-Klein', display_name: 'Flux2-Klein', backend_engine: 'Flux', engine_type: 'image', scene: false,
      models_config: { base_model: 'flux.safetensors', loras: [{ enabled: true, model: 'default.safetensors', weight: 0.8 }] },
      generation_config: { image_number: 1 }, resolution_config: { template: 'Flux' },
    }
    const payload = buildSimpaiRunPayload({ ...base, preset })
    const node = payload.preset_node as Record<string, any>
    expect(node.node_type).toBe('classic')
    expect(node.type).toBeUndefined()
    expect(node.runtime.scene_frontend).toBe('')
    expect(node.classic_mode).toBe('t2i')
    expect(node.params.seed_random).toBe(true)
    expect(node.ip_params.types).toHaveLength(4)
    expect(node.enhance_params.regions).toHaveLength(3)
    expect(node.models_config.defaults).toBe(preset.models_config)
    expect(node.models_config.defaults.loras[0].model).toBe('default.safetensors')
  })

  it('uses theme defaults and task method for a scene preset', () => {
    const preset: SimpaiPreset = {
      name: 'scene-test', backend_engine: 'Wan', engine_type: 'video', scene: true,
      default_prompt: '默认提示词',
      schema: {
        themes: ['portrait'], default_theme: 'portrait', params: [
          { key: 'scene_steps', label: 'Steps', type: 'number', default: 10 },
          { key: 'scene_aspect_ratio', label: 'Aspect Ratio', type: 'choice', default: '16:9' },
        ],
        per_theme: { portrait: { task_method: 'portrait_task', defaults: { scene_steps: 18, scene_aspect_ratio: '9:16' } } },
      },
    }
    const defaults = defaultSimpaiParams(preset, 'portrait')
    expect(defaults).toMatchObject({ prompt: '默认提示词', negative_prompt: '', seed_random: true, image_seed: 0, scene_steps: 18 })
    expect(defaults.scene_aspect_ratio).toBeUndefined()
    const payload = buildSimpaiRunPayload({ ...base, preset, theme: 'portrait', params: defaults })
    const node = payload.preset_node as Record<string, any>
    expect(node.type).toBe('preset')
    expect(node.runtime).toMatchObject({ scene_frontend: 'scene', scene_theme: 'portrait', task_method: 'portrait_task' })
  })

  it('turns a selected canvas ratio into explicit backend dimensions and compatible params', () => {
    const preset: SimpaiPreset = {
      name: 'ratio-test', backend_engine: 'Comfy', engine_type: 'image', scene: true,
      resolution_config: { default_aspect_ratio: '720*1280' },
    }
    const payload = buildSimpaiRunPayload({
      ...base,
      preset,
      resolutionOverrides: { aspect_ratio: '1280*720' },
    })
    const node = payload.preset_node as Record<string, any>
    expect(node.resolution_config.mode).toBe('custom')
    expect(node.resolution_config.overrides).toMatchObject({
      aspect_ratio: '1280*720', width: 1280, height: 720, use_input_aspect: false,
      random_aspect_ratio: false, random_aspect_ratio_checkbox: false,
    })
    expect(node.params).toMatchObject({
      aspect_ratio: '1280*720', aspect_ratios_selection: '1280*720', scene_aspect_ratio: '1280*720',
    })
  })
})
