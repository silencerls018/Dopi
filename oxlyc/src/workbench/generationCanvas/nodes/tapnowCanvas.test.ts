import { describe, expect, it } from 'vitest'
import { tapnowArguments } from '../../../../electron/catalog/tapnowArguments'
import { parseTapnowDetail, tapnowModelKey, type TapnowModel } from '../../../../electron/catalog/tapnowSchema'
import { imageEditGuardError, taskTemplateParams } from '../../../../electron/catalog/taskParams'
import type { ModelOption } from '../../../config/models'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { reconcileAutomaticImageModes } from '../model/automaticImageMode'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../runner/catalogTaskResolve'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { applyArchetypeModeSwitch } from './controls/archetypeMeta'
import { encodeMention } from '../../assets/promptMentions'
import { disconnectedMentionUrls } from '../../assets/disconnectedMentions'
import { currentMentionReferences } from './mentionCandidates'

// Only the public input fields relevant to this interaction. Never use a real account in this suite.
const common = { prompt: { type: 'string' }, model: { type: 'string' } }
const image = parseTapnowDetail({
  name: 'seedream-5.5', kind: 'image', tools: ['create_image'], reference_images_max: 10,
  parameters: { resolution: { type: 'string', values: ['1K', '2K', '4K'], default: '1K' } },
}, { ...common, image_ids: { maxItems: 20 }, resolution: { type: 'string' } }, true)!
const modes = ['text_to_video', 'image_to_video', 'first_last_frame', 'reference']
const video = parseTapnowDetail({
  name: 'seedance-2.0-mini', kind: 'video', tools: ['create_video'], modes,
  mode_details: {
    text_to_video: { images: { min: 0, max: 0 }, parameters: { aspect_ratio: { values: ['16:9', '9:16'] } } },
    image_to_video: { images: { min: 1, max: 1 }, parameters: {} },
    first_last_frame: { images: { min: 2, max: 2 }, parameters: {
      aspect_ratio: { from_image: true }, duration: { values: [4, 5, 6], default: 5 }, generate_audio: { default: true },
    } },
    reference: { images: { min: 1, max: 9 }, parameters: {} },
  },
}, { ...common, mode: { enum: modes }, image_ids: { maxItems: 50 }, aspect_ratio: { type: 'string' },
  duration: { type: 'integer' }, generate_audio: { type: 'boolean' } }, true)!
const audio = parseTapnowDetail({
  name: '11lab-v3', kind: 'audio', tools: ['create_audio'], modes: ['speech', 'music'],
  mode_details: {
    speech: { parameters: { voice: { type: 'string', values: ['adam', 'alice'] } } },
    music: { parameters: { duration: { type: 'integer', min: 3, max: 300, default: 30 } } },
  },
}, { ...common, mode: { enum: ['speech', 'music'] }, voice: { type: 'string' }, duration: { type: 'integer' } }, false)!

const target = (kind: TapnowModel['kind']): GenerationCanvasNode =>
  ({ id: 'target', kind, title: 'Target', prompt: 'Canvas fixture', position: { x: 400, y: 0 } })
const source = (id: string): GenerationCanvasNode => ({
  id, title: id, kind: 'asset', position: { x: 0, y: 0 },
  result: { id, createdAt: 1, type: 'image', url: `oxlyc-local://asset/project/${id}.png` },
})
function select(model: TapnowModel, inputs: Array<[GenerationCanvasNode, GenerationCanvasEdge['mode']]> = [],
  mode?: string, node = target(model.kind)) {
  const key = tapnowModelKey(model)
  const option: ModelOption = { value: key, modelKey: key, vendor: 'tapnow', label: model.name, meta: { tapnowModel: model } }
  const nodes = inputs.map(([input]) => input)
  const edges = inputs.map(([input, mode]) => ({ id: 'edge-' + input.id, source: input.id, target: node.id, mode }))
  const patch = buildNodeModelChangePatch({ node, nodes: [...nodes, node], edges, modelOptions: [option], value: key, vendor: 'tapnow' })
  const selected = { ...node, ...patch }
  if (mode) selected.meta = applyArchetypeModeSwitch(selected.meta, archetypeForNode(selected)!, mode)
  return { selected, references: resolveGenerationReferences(selected, { nodes: [...nodes, selected], edges }) }
}

describe('TapNow account models on the generation canvas', () => {
  it('keeps repeated mentions recoverable while omitting the disconnected image from the actual upload plan', () => {
    const first = source('first')
    const second = source('second')
    const a = first.result!.url!
    const b = second.result!.url!
    const { selected } = select(image, [[first, 'reference'], [second, 'reference']])
    selected.prompt = encodeMention(b) + '看向' + encodeMention(a) + '，靠近' + encodeMention(a)
    const nodes = [first, second, selected]
    const edges = [first, second].map(input => ({
      id: input.id, source: input.id, target: selected.id, mode: 'reference' as const,
    }))
    const preview = (links: GenerationCanvasEdge[]) => {
      const panel = currentMentionReferences(selected, nodes, links)
      const references = resolveGenerationReferences(selected, { nodes, edges: links })
      const { request } = buildCatalogTaskRequest(selected, { references })
      const { refs } = tapnowArguments(image, request.prompt, taskTemplateParams(request))
      return { missing: disconnectedMentionUrls(selected, panel), images: refs.image, prompt: request.prompt }
    }
    expect(preview([edges[1]])).toEqual({ missing: [a, a], images: [b], prompt: '@image1看向，靠近' })
    const restored = { missing: [], images: [b, a], prompt: '@image1看向@image2，靠近@image2' }
    expect(preview([edges[1], edges[0]])).toEqual(restored)
    selected.meta = { ...selected.meta, referenceImageUrls: [a] }
    expect(preview([edges[1]])).toEqual(restored)
  })

  it('binds the image schema, sends the linked edit and returns to text mode when disconnected', () => {
    const input = source('subject')
    const { selected, references } = select(image, [[input, 'reference']])
    expect(selected.meta.tapnowModel).toEqual(image)
    expect(selected.meta.archetype).toMatchObject({ modeId: 'reference' })
    const { vendor, request } = buildCatalogTaskRequest(selected, { references })
    expect(vendor).toBe('tapnow')
    expect(request.kind).toBe('image_edit')
    expect(taskTemplateParams(request)).toMatchObject({ tapnow_images: [input.result!.url], tapnow_mode: 'reference' })
    expect(tapnowArguments(image, request.prompt, taskTemplateParams(request))).toMatchObject({
      tool: 'create_image', args: { model: 'seedream-5.5', resolution: '1K' }, refs: { image: [input.result!.url] },
    })
    expect(imageEditGuardError(request.kind, request, true, image.name)).toBeNull()
    reconcileAutomaticImageModes([input, selected], [])
    const text = buildCatalogTaskRequest(selected).request
    expect(text.kind).toBe('text_to_image')
    expect(text.extras?.archetypeInput).toMatchObject({ tapnow_mode: 'text' })
    expect(tapnowArguments(image, text.prompt, taskTemplateParams(text)).refs.image).toEqual([])
  })

  it('uses the new TapNow slots when changing from a previous text-only image model', () => {
    const previous = { ...target('image'), meta: {
      modelVendor: 'apimart', modelKey: 'imagen-4', archetype: { id: 'imagen-4', modeId: 'text' },
    } }
    const { selected, references } = select(image, [[source('edit'), 'reference']], undefined, previous)
    expect(archetypeForNode(selected)?.identifierPatterns).toContain(tapnowModelKey(image))
    expect(buildCatalogTaskRequest(selected, { references }).request.kind).toBe('image_edit')
  })

  it('keeps first and last frame roles in the wire request even when the last edge was connected first', () => {
    const first = source('opening'), last = source('closing')
    const { selected, references } = select(video, [[last, 'last_frame'], [first, 'first_frame']], 'first_last_frame')
    expect(selected.meta.archetype).toMatchObject({ modeId: 'first_last_frame' })
    const profile = archetypeForNode(selected)!
    const params = profile.modes.find(mode => mode.id === 'first_last_frame')!.params
    expect(params.map(p => p.key)).toEqual(['duration', 'generate_audio'])
    const { request } = buildCatalogTaskRequest({ ...selected, meta: { ...selected.meta, duration: 6, generate_audio: false } }, { references })
    expect(request.kind).toBe('image_to_video')
    expect(taskTemplateParams(request)).toMatchObject({
      tapnow_mode: 'first_last_frame', tapnow_first: first.result!.url, tapnow_last: last.result!.url, duration: 6, generate_audio: false,
    })
    expect(imageEditGuardError(request.kind, request, true, video.name)).toBeNull()
    const { tool, args, refs } = tapnowArguments(video, request.prompt, taskTemplateParams(request))
    expect(tool).toBe('create_video')
    expect(args).toMatchObject({ mode: 'first_last_frame', duration: 6, generate_audio: false })
    expect(args).not.toHaveProperty('aspect_ratio')
    expect(refs.image).toEqual([first.result!.url, last.result!.url])
  })

  it('distinguishes a pair of reference images from a first/last frame pair', () => {
    const actor = source('actor'), location = source('location')
    const { selected, references } = select(video, [[actor, 'reference'], [location, 'reference']], 'reference')
    const { request } = buildCatalogTaskRequest(selected, { references })
    const { args, refs } = tapnowArguments(video, request.prompt, taskTemplateParams(request))
    expect(args.mode).toBe('reference')
    expect(refs.image).toEqual([actor.result!.url, location.result!.url])
  })

  it('prevents a text-only video request from silently dropping linked images', () => {
    const { selected, references } = select(video, [[source('input'), 'reference']], 'text_to_video')
    expect(() => {
      const { request } = buildCatalogTaskRequest(selected, { references })
      tapnowArguments(video, request.prompt, taskTemplateParams(request))
    }).toThrow(/参考图|参考素材/)
  })

  it('routes audio to the selected capability and uses the new mode on switching to music', () => {
    const { selected } = select(audio)
    const speech = buildCatalogTaskRequest({ ...selected, meta: { ...selected.meta, voice: 'alice' } }).request
    expect(speech.kind).toBe('text_to_audio')
    expect(taskTemplateParams(speech)).toMatchObject({ tapnow_mode: 'speech', voice: 'alice' })
    const meta = applyArchetypeModeSwitch({ ...selected.meta, voice: 'alice' }, archetypeForNode(selected)!, 'music')
    const music = buildCatalogTaskRequest({ ...selected, meta: { ...meta, duration: 30 } }).request
    expect(music.kind).toBe('text_to_audio')
    expect(taskTemplateParams(music)).toMatchObject({ tapnow_mode: 'music', duration: 30 })
    const { tool, args } = tapnowArguments(audio, music.prompt, taskTemplateParams(music))
    expect(tool).toBe('create_audio')
    expect(args).toMatchObject({ mode: 'music', duration: 30 })
    expect(args).not.toHaveProperty('voice')
  })

  it.each([image, video, audio])('restores the live $kind profile before executing an assistant-created draft', async model => {
    const modelKey = tapnowModelKey(model)
    const draft = { ...target(model.kind), meta: { modelKey, modelVendor: 'tapnow' } }
    const dates = { createdAt: '2026-01-01', updatedAt: '2026-01-01' }
    const hydrated = await resolveExecutableNodeFromCatalog(draft, {
      listCatalogModels: async () => [{ ...dates, modelKey, vendorKey: 'tapnow', labelZh: model.name, kind: model.kind,
        enabled: true, meta: { tapnowModel: model, tapnowScope: 'session-only' } }],
      listCatalogVendors: async () => [{ ...dates, key: 'tapnow', name: 'TapNow', enabled: true, authType: 'bearer', hasApiKey: true }],
    })
    expect(hydrated.meta?.tapnowModel).toEqual(model)
    expect(hydrated.meta).not.toHaveProperty('tapnowScope')
    expect(archetypeForNode(hydrated)?.modes.map(m => m.id)).toEqual(model.modes.map(m => m.id))
    expect(taskTemplateParams(buildCatalogTaskRequest(hydrated).request).tapnow_mode).toBe(model.modes[0].id)
  })
})
