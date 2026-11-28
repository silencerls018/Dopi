import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'

export type CThinkUploadAsset = { name: string; mime: string; size: number; dataUrl: string }

type BuildInput = {
  nodeId: string
  projectId: string
  runId: string
  preset: SimpaiPreset
  theme: string
  params: Record<string, unknown>
  modelOverrides: Record<string, unknown>
  resolutionOverrides?: Record<string, unknown>
  generationOverrides?: Record<string, unknown>
  uploads: Record<string, CThinkUploadAsset>
}

const CLASSIC_REGION_PROMPTS = ['face', 'hand', 'eye'] as const

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function explicitResolution(overrides: Record<string, unknown>): Record<string, unknown> {
  const raw = String(overrides.aspect_ratio || '').trim()
  const size = raw.split('|', 1)[0].trim().match(/^(\d+)\s*[*x×]\s*(\d+)$/i)
  if (!size) return overrides
  const width = Number(size[1])
  const height = Number(size[2])
  const aspectRatio = `${width}*${height}`
  return {
    ...overrides,
    aspect_ratio: aspectRatio,
    width,
    height,
    use_input_aspect: false,
    random_aspect_ratio: false,
    random_aspect_ratio_checkbox: false,
  }
}

export function isScenePreset(preset: SimpaiPreset): boolean {
  return Boolean(preset.scene || record(preset.schema).scene_frontend)
}

function promptSnapshot(preset: SimpaiPreset) {
  return {
    default_styles: Array.isArray(preset.default_styles) ? preset.default_styles : [],
    default_prompt: String(preset.default_prompt || ''),
    default_prompt_negative: String(preset.default_prompt_negative || ''),
  }
}

export function defaultSimpaiParams(preset: SimpaiPreset, theme = ''): Record<string, unknown> {
  if (!isScenePreset(preset)) {
    const params: Record<string, unknown> = {
      prompt: String(preset.default_prompt || ''),
      negative_prompt: String(preset.default_prompt_negative || ''),
      seed_random: true,
      image_seed: 0,
      image_number: Number(preset.generation_config?.image_number || 1) || 1,
      uov_method: 'Upscale (1.5x)',
      inpaint_mode: 'Inpaint or Outpaint (default)',
      inpaint_denoising_strength: 1,
      inpaint_respective_field: 0.618,
      inpaint_engine: null,
      inpaint_disable_initial_latent: false,
      invert_mask: false,
      inpaint_additional_prompt: '',
      outpaint_selections: [],
      enhance_uov_method: 'Disabled',
      enhance_uov_strength: 0.5,
      enhance_uov_processing_order: 'Before First Enhancement',
      enhance_uov_prompt_type: 'Original Prompts',
    }
    CLASSIC_REGION_PROMPTS.forEach((prompt, index) => {
      const prefix = `enhance_region_${index + 1}`
      Object.assign(params, {
        [`${prefix}_enabled`]: true,
        [`${prefix}_dino_prompt`]: prompt,
        [`${prefix}_prompt`]: '',
        [`${prefix}_negative_prompt`]: '',
        [`${prefix}_mask_model`]: 'sam',
        [`${prefix}_mask_cloth_category`]: 'full',
        [`${prefix}_mask_sam_model`]: 'vit_b',
        [`${prefix}_mask_text_threshold`]: 0.25,
        [`${prefix}_mask_box_threshold`]: 0.3,
        [`${prefix}_mask_sam_max_detections`]: 0,
        [`${prefix}_inpaint_disable_initial_latent`]: false,
        [`${prefix}_inpaint_engine`]: 'None',
        [`${prefix}_inpaint_strength`]: 0.5,
        [`${prefix}_inpaint_respective_field`]: 0.2,
        [`${prefix}_inpaint_erode_or_dilate`]: 0,
        [`${prefix}_mask_invert`]: false,
      })
    })
    return params
  }
  const schema = preset.schema || {}
  const activeTheme = theme || schema.default_theme || schema.themes?.[0] || ''
  const themeInfo = record(record(schema.per_theme)[activeTheme])
  const themeDefaults = record(themeInfo.defaults)
  const params: Record<string, unknown> = {
    prompt: String(preset.default_prompt || ''),
    negative_prompt: String(preset.default_prompt_negative || ''),
    seed_random: true,
    image_seed: 0,
    ...Object.fromEntries(
      (schema.params || [])
        .filter(
          (item) =>
            item.visible !== false &&
            item.interactive !== false &&
            !['aspect_ratio', 'scene_aspect_ratio', 'aspect_ratios_selection'].includes(item.key),
        )
        .map((item) => [
          item.key,
          Object.prototype.hasOwnProperty.call(themeDefaults, item.key)
            ? themeDefaults[item.key]
            : (item.default ?? ''),
        ]),
    ),
  }
  Object.entries(themeDefaults).forEach(([key, value]) => {
    if (!['aspect_ratio', 'scene_aspect_ratio', 'aspect_ratios_selection'].includes(key)) params[key] = value
  })
  return params
}

function classicRegions(params: Record<string, unknown>) {
  return CLASSIC_REGION_PROMPTS.map((fallback, index) => {
    const prefix = `enhance_region_${index + 1}`
    return {
      enabled: params[`${prefix}_enabled`] ?? true,
      dino_prompt: params[`${prefix}_dino_prompt`] ?? fallback,
      prompt: params[`${prefix}_prompt`] ?? '',
      negative_prompt: params[`${prefix}_negative_prompt`] ?? '',
      mask_model: params[`${prefix}_mask_model`] ?? 'sam',
      mask_cloth_category: params[`${prefix}_mask_cloth_category`] ?? 'full',
      mask_sam_model: params[`${prefix}_mask_sam_model`] ?? 'vit_b',
      mask_text_threshold: params[`${prefix}_mask_text_threshold`] ?? 0.25,
      mask_box_threshold: params[`${prefix}_mask_box_threshold`] ?? 0.3,
      mask_sam_max_detections: params[`${prefix}_mask_sam_max_detections`] ?? 0,
      inpaint_disable_initial_latent: params[`${prefix}_inpaint_disable_initial_latent`] ?? false,
      inpaint_engine: params[`${prefix}_inpaint_engine`] ?? 'None',
      inpaint_strength: params[`${prefix}_inpaint_strength`] ?? 0.5,
      inpaint_respective_field: params[`${prefix}_inpaint_respective_field`] ?? 0.2,
      inpaint_erode_or_dilate: params[`${prefix}_inpaint_erode_or_dilate`] ?? 0,
      mask_invert: params[`${prefix}_mask_invert`] ?? false,
    }
  })
}

function commonPresetNode(input: BuildInput) {
  const { preset, theme, modelOverrides, resolutionOverrides = {}, generationOverrides = {} } = input
  const schema = preset.schema || {}
  const themeInfo = record(record(schema.per_theme)[theme])
  const resolvedResolution = explicitResolution(resolutionOverrides)
  return {
    id: `preset-${input.nodeId}`,
    title: preset.display_name || preset.name,
    preset: { name: preset.name, display_name: preset.display_name || preset.name, snapshot: promptSnapshot(preset) },
    runtime: {
      backend_engine: preset.backend_engine || 'Current',
      engine_type: preset.engine_type || 'image',
      scene_frontend: isScenePreset(preset) ? 'scene' : '',
      scene_theme: isScenePreset(preset) ? theme : '',
      task_method: String(themeInfo.task_method || preset.task_method || ''),
    },
    models_config: {
      mode: Object.keys(modelOverrides).length ? 'custom' : 'preset_default',
      defaults: preset.models_config || {},
      overrides: modelOverrides,
    },
    styles_config: {
      mode: 'preset_default',
      defaults: { style_selections: Array.isArray(preset.default_styles) ? preset.default_styles : [] },
      overrides: {},
    },
    resolution_config: {
      mode: Object.keys(resolvedResolution).length ? 'custom' : 'preset_default',
      defaults: preset.resolution_config || {},
      overrides: resolvedResolution,
    },
    generation_config: {
      mode: Object.keys(generationOverrides).length ? 'custom' : 'preset_default',
      defaults: preset.generation_config || {},
      overrides: generationOverrides,
    },
    model_requirements: {
      model_list: preset.model_list || [],
      has_model_probe: Boolean(preset.has_model_probe),
      source: preset.source || '',
    },
    upload_slots: {},
    text_inputs: {},
  }
}

export function buildSimpaiRunPayload(input: BuildInput): Record<string, unknown> {
  const common = commonPresetNode(input)
  const resolution = explicitResolution(input.resolutionOverrides || {})
  const selectedSize = String(resolution.aspect_ratio || '')
  const params: Record<string, unknown> = {
    ...defaultSimpaiParams(input.preset, input.theme),
    ...input.params,
    ...(input.generationOverrides || {}),
    ...(selectedSize
      ? {
          aspect_ratio: selectedSize,
          aspect_ratios_selection: selectedSize,
          scene_aspect_ratio: selectedSize,
        }
      : {}),
  }
  let presetNode: Record<string, unknown>
  if (isScenePreset(input.preset)) {
    presetNode = { ...common, type: 'preset', schema: input.preset.schema || {}, params }
  } else {
    const ipTypes = Array.from({ length: 4 }, (_, index) => String(params[`ip_type_${index}`] || 'ImagePrompt'))
    const ipStops = Array.from({ length: 4 }, (_, index) => Number(params[`ip_stop_${index}`] ?? 0.5))
    const ipWeights = Array.from({ length: 4 }, (_, index) => Number(params[`ip_weight_${index}`] ?? 1))
    ipTypes.forEach((value, index) => {
      params[`ip_type_${index}`] ??= value
      params[`ip_stop_${index}`] ??= ipStops[index]
      params[`ip_weight_${index}`] ??= ipWeights[index]
    })
    Object.assign(params, {
      enhance_checkbox: false,
      mixing_image_prompt_and_vary_upscale: false,
      mixing_image_prompt_and_inpaint: false,
    })
    const regions = classicRegions(params)
    presetNode = {
      ...common,
      node_type: 'classic',
      classic_mode: 't2i',
      current_tab: 'ip',
      params,
      ip_params: { images: [null, null, null, null], types: ipTypes, stops: ipStops, weights: ipWeights, count: 1 },
      uov_params: { method: params.uov_method, image: null },
      inpaint_params: {
        image: null,
        mask: null,
        mode: params.inpaint_mode,
        denoising_strength: params.inpaint_denoising_strength,
        respective_field: params.inpaint_respective_field,
        engine: params.inpaint_engine,
        disable_initial_latent: params.inpaint_disable_initial_latent,
        invert_mask: params.invert_mask,
        additional_prompt: params.inpaint_additional_prompt,
        outpaint: params.outpaint_selections,
      },
      enhance_params: {
        image: null,
        uov_method: params.enhance_uov_method,
        uov_strength: params.enhance_uov_strength,
        uov_processing_order: params.enhance_uov_processing_order,
        uov_prompt_type: params.enhance_uov_prompt_type,
        regions,
      },
    }
  }
  const assetSources = Object.fromEntries(
    Object.entries(input.uploads).map(([slot, asset]) => [
      slot,
      {
        node_id: `${input.nodeId}:${slot}`,
        type: asset.mime.split('/')[0],
        title: asset.name,
        asset: {
          kind: 'browser_upload',
          asset_id: `${input.nodeId}:${slot}:${asset.size}`,
          name: asset.name,
          mime: asset.mime,
          size: asset.size,
          data_url: asset.dataUrl,
        },
        mask: null,
        source: { kind: 'oxlyc_upload', node_id: input.nodeId },
      },
    ]),
  )
  presetNode.upload_slot_sources = assetSources
  return {
    project_id: `oxlyc-${input.projectId}`,
    run_id: input.runId,
    placeholder_node_id: input.nodeId,
    created_at: new Date().toISOString(),
    preset_node: presetNode,
    upload_edges: [],
    config_edges: [],
    text_edges: [],
    user_context: {},
    keep_vlm_model_loaded: false,
    asset_sources: assetSources,
    wildcard_preview: {},
  }
}

export function buildSimpaiModelProbe(preset: SimpaiPreset, theme = '', modelOverrides: Record<string, unknown> = {}): Record<string, unknown> {
  return buildSimpaiRunPayload({
    nodeId: 'model-probe',
    projectId: 'probe',
    runId: 'model-probe',
    preset,
    theme,
    params: {},
    modelOverrides,
    uploads: {},
  }).preset_node as Record<string, unknown>
}
