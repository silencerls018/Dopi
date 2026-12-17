import { describe, expect, it } from 'vitest'
import { disconnectedMentionUrls } from '../../assets/disconnectedMentions'
import { encodeMention } from '../../assets/promptMentions'
import { doubaoMediaModels, type DoubaoMediaOptions } from '../../../../electron/ai/nativeMedia/doubaoModels'
import { nativeParameterValues } from '../../../../electron/ai/nativeMedia/parameters'
import { nativeMediaMappings } from '../../../../electron/catalog/nativeMediaCatalog'
import { taskTemplateParams } from '../../../../electron/catalog/taskParams'
import { isCatalogVendorConnected } from '../../../../electron/shared/catalogVendorConnection'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import { nativeMediaVendorKey, type NativeMediaKind } from '../../../desktop/nativeMediaBridgeTypes'
import { generationControlPatch } from '../components/generationSettingsModel'
import { createGenerationNode } from '../model/graphOps'
import { reconcileAutomaticImageModes } from '../model/automaticImageMode'
import { selectConnectionEdgeMode, validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { resolveNodeArraySlots } from '../model/nodeAssetDrop'
import { removePanelReference } from './removePanelReference'
import { buildCatalogTaskRequest, isSlowLaneBackend, resolvePollBudget } from '../runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../runner/catalogTaskResolve'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { canRunGenerationNode } from '../runner/generationRunController'
import { resolveUsableModelForNode } from '../runner/usableVendorModel'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { resolveComposerModelOption } from './composerModelSelection'
import { modelAspectRatioPatch } from './controls/parameterControlModel'
import { inlineParameterPresentation } from './inlineParameterPresentation'
import { doubaoMediaNotices } from './inlineGenerationModes'
import { chooseDefaultModelOption, resolveRenderedControls } from './nodeModelArchetype'
import { resolveReferencePanel } from './referenceNumbering'
import { planCanvasAssetReference } from './planCanvasAssetReference'

const source = { ...createGenerationNode({ id: 'source', kind: 'image' }), result: { type: 'image' as const, url: 'oxlyc-local://asset/project/source.png' } }
const edge = { id: 'edge', source: source.id, target: 'target', mode: 'reference' as const }
const upload = 'oxlyc-local://asset/project/upload.png'

function setup(kind: NativeMediaKind, menu?: DoubaoMediaOptions) {
  const [model] = doubaoMediaModels(kind, menu)
  const vendorKey = nativeMediaVendorKey('doubao', kind)
  const row = {
    vendorKey, kind, modelKey: `${vendorKey}/${model.id}`, enabled: true,
    labelZh: `豆包 · ${model.name}`, meta: { nativeMedia: model }, createdAt: '', updatedAt: '',
  }
  const [option] = toCatalogModelOptions([row])
  const draft = { ...createGenerationNode({ id: 'target', kind }), prompt: '海面上升起月亮' }
  const { meta } = buildNodeModelChangePatch({
    node: draft, nodes: [draft], edges: [], modelOptions: [option], value: option.value, vendor: option.vendor,
  })
  const node = { ...draft, meta }
  const controls = resolveRenderedControls(option, meta, kind === 'image', kind === 'video')
  return { row, model, option, node, controls }
}

describe('Doubao desktop canvas generation', () => {
  it('keeps the account-specific menu and its defaults when selecting a node model', () => {
    const menu = {
      image: [{ id: 'seedream-5.5', name: 'Seedream 5.5', model: 'img', ratios: ['16:9'], backgrounds: ['enable'] }],
      video: [{ id: 'seedance-2.0-fast', name: 'Seedance 2.0 Fast', model: 'vid', ratios: ['9:16'], durations: [5, 10] }],
    }
    const image = setup('image', menu)
    const video = setup('video', menu)
    expect(image.node.meta).toMatchObject({ native_aspect_ratio: '16:9', native_background: 'transparent' })
    expect(video.node.meta).toMatchObject({ native_aspect_ratio: '9:16', native_duration: 5 })
    expect(video.controls[1]).toMatchObject({ type: 'select' })
    expect(video.controls[1].options.map(o => typeof o === 'string' ? o : o.value)).toEqual([5, 10])
    expect(inlineParameterPresentation(video.node).parts).toEqual(['9:16', '默认', '5s'])
  })

  it('renders all Seedream ratios and both backgrounds together and submits the selected values', () => {
    const { model, option, node, controls } = setup('image')
    expect(option.label).toBe('豆包 · Seedream 5.5')
    expect(node.meta).toMatchObject({ native_aspect_ratio: 'auto', native_background: 'keep' })
    expect(controls.map(c => c.key)).toEqual(['native_aspect_ratio', 'native_background'])
    expect(controls[0].options.map(o => typeof o === 'string' ? o : o.value))
      .toEqual(['auto', '9:21', '9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9', '21:9'])
    const meta = { ...node.meta, ...generationControlPatch(controls[0], '9:21'), ...generationControlPatch(controls[1], 'transparent') }
    expect(inlineParameterPresentation({ ...node, meta })).toMatchObject({ parts: ['9:21', '透明背景'], advanced: false })
    const { vendor, request } = buildCatalogTaskRequest({ ...node, meta })
    expect(vendor).toBe('doubao-native-image')
    expect(request).toMatchObject({ kind: 'text_to_image', prompt: node.prompt, extras: { modelKey: option.value } })
    expect(nativeParameterValues(model.parameters!.text_to_image!, taskTemplateParams(request)))
      .toEqual({ aspect_ratio: '9:21', background: 'transparent' })
    expect(isSlowLaneBackend(request.kind, vendor)).toBe(true)
  })

  it('enables Seedance without a frame, starts on automatic / 15s and passes numeric durations', () => {
    const { model, option, node, controls } = setup('video')
    expect(option.label).toBe('豆包 · Seedance 2.0 Fast')
    expect(resolvePollBudget('text_to_video', option.vendor!).hardMs).toBeGreaterThan(60 * 60_000)
    expect(node.meta).toMatchObject({ native_aspect_ratio: 'auto', native_duration: 15 })
    expect(canRunGenerationNode(node)).toBe(true)
    expect(canRunGenerationNode({ ...node, meta: { modelVendor: option.vendor, modelKey: option.value } })).toBe(true)
    expect(inlineParameterPresentation(node).parts).toEqual(['自动', '默认', '15s'])
    expect(controls.map(c => c.key)).toEqual(['native_aspect_ratio', 'native_duration', 'native_resolution'])
    expect(controls[0].options.map(o => typeof o === 'string' ? o : o.value))
      .toEqual(['auto', '3:4', '4:3', '9:16', '16:9', '1:1', '21:9'])
    const durations = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
    expect(controls[1]).toMatchObject({ type: 'number', min: 4, max: 15, step: 1 })
    expect(model.parameters!.text_to_video![1].type).toBe('select')
    expect(controls[1].options.map(o => typeof o === 'string' ? o : o.value)).toEqual(durations)
    for (const duration of durations) {
      const meta = { ...node.meta, ...modelAspectRatioPatch(controls, '16:9'), ...generationControlPatch(controls[1], String(duration)) }
      const { vendor, request } = buildCatalogTaskRequest({ ...node, meta })
      expect(vendor).toBe('doubao-native-video')
      expect(request).toMatchObject({ kind: 'text_to_video', prompt: node.prompt, extras: { modelKey: option.value } })
      expect(nativeParameterValues(model.parameters!.text_to_video!, taskTemplateParams(request)))
        .toEqual({ aspect_ratio: '16:9', duration })
    }
  })

  it('uses the existing resolution group for preferences and native choices in both video modes', () => {
    for (const resolutions of [undefined, ['720p', '1080p'], []]) {
      const { node, model, controls } = setup('video', { image: [], video: [
        { id: 'seedance-2.5', name: 'Seedance 2.5', model: 'test', ratios: ['auto'], durations: [5], resolutions, maxReferences: 1 },
      ] })
      const resolution = controls.find(control => control.key === 'native_resolution')
      if (resolutions?.length === 0) {
        expect(resolution).toBeUndefined()
        continue
      }
      expect(resolution!.options.map(o => typeof o === 'string' ? o : o.value)).toEqual(['', ...(resolutions ?? ['480p', '720p', '1080p'])])
      const meta = { ...node.meta, ...generationControlPatch(resolution!, '720p') }
      expect(inlineParameterPresentation({ ...node, meta }).parts).toEqual(['自动', '720p', '5s'])
      for (const images of [[], [upload]]) {
        const { request } = buildCatalogTaskRequest({ ...node, meta }, { references: { referenceImages: images } })
        const mode = images.length ? 'image_to_video' : 'text_to_video'
        expect(request.kind).toBe(mode)
        expect(nativeParameterValues(model.parameters![mode]!, taskTemplateParams(request))).toEqual({
          duration: 5, aspect_ratio: 'auto', [resolutions ? 'resolution' : 'preferred_resolution']: '720p',
        })
      }
    }
  })

  it('offers a first image slot, promotes uploads to editing and goes back to text on removal', () => {
    const { node, model } = setup('image')
    expect(resolveReferencePanel(node, [node], []).slots[0]?.slot).toMatchObject({ slotKind: 'image_ref', max: model.maxReferences })
    expect(planCanvasAssetReference({ sourceNodeId: source.id, targetNodeId: node.id, nodes: [node, source], edges: [],
      slotMax: model.maxReferences!, slotMetaKey: 'referenceImageUrls' })).toMatchObject({ ok: true, mode: 'reference' })
    expect(buildCatalogTaskRequest(node).request.kind).toBe('text_to_image')
    node.meta.referenceImageUrls = [upload]
    reconcileAutomaticImageModes([node], [])
    expect(node.meta.archetype).toMatchObject({ modeId: 'image_edit' })
    expect(doubaoMediaNotices(node).billingWarning).toBe(false)
    expect(canRunGenerationNode(node)).toBe(true)
    const { request } = buildCatalogTaskRequest(node)
    expect(request.kind).toBe('image_edit')
    expect(taskTemplateParams(request).reference_images).toEqual([upload])
    node.meta.referenceImageUrls = []
    expect(() => buildCatalogTaskRequest(node)).toThrow('需要参考图片')
    reconcileAutomaticImageModes([node], [])
    expect(buildCatalogTaskRequest(node).request.kind).toBe('text_to_image')
  })

  it('sends linked images first, merges uploads without duplicates, and accepts the resolver’s implicit first frame', () => {
    const { node, model } = setup('image')
    node.meta.referenceImageUrls = [upload, source.result.url]
    node.meta.native_background = 'transparent'
    node.meta.native_aspect_ratio = '4:3'
    const nodes = [source, node], edges = [edge]
    expect(validateReferenceEdge(source, node, 'reference')).toEqual({ ok: true })
    reconcileAutomaticImageModes(nodes, edges)
    const references = resolveGenerationReferences(node, { nodes, edges })
    expect(references.firstFrameUrl).toBe(source.result.url)
    const { request } = buildCatalogTaskRequest(node, { references })
    expect(request.kind).toBe('image_edit')
    const params = taskTemplateParams(request)
    expect(params.reference_images).toEqual([source.result.url, upload])
    expect(params.first_frame_url).toBeUndefined()
    expect(nativeParameterValues(model.parameters!.image_edit!, params)).toEqual({ aspect_ratio: '4:3', background: 'transparent' })
  })

  it('upgrades old text-only snapshots and resolves the exact current schema for headless runs', async () => {
    const { node, row, model } = setup('image')
    node.meta.nativeMedia = { ...model, modes: ['text_to_image'], maxReferences: 0, parameters: { text_to_image: model.parameters!.text_to_image } }
    expect(validateReferenceEdge(source, node, 'reference')).toEqual({ ok: true })
    const references = resolveGenerationReferences(node, { nodes: [source, node], edges: [edge] })
    expect(buildCatalogTaskRequest(node, { references }).request.kind).toBe('image_edit')
    expect(node.meta.archetype).toMatchObject({ modeId: 'text_to_image' })
    const executable = await resolveExecutableNodeFromCatalog(node, {
      listCatalogVendors: async () => [{ key: row.vendorKey, name: '豆包', enabled: true, authType: 'none' }],
      listCatalogModels: async () => [row],
    })
    expect(executable.meta?.nativeMedia).toEqual(model)
  })

  it.each(['5.0 Flash', '4.5', '4.0'])('switches to Seedream %s without retaining transparent background', version => {
    const { node, option } = setup('image')
    node.meta.native_background = 'transparent'
    const name = 'Seedream ' + version
    const id = name.toLowerCase().replace(/\s+/g, '-')
    const other = setup('image', { image: [{ id, name, model: name, ratios: ['auto', '16:9'], backgrounds: [] }], video: [] })
    expect(doubaoMediaNotices(other.node).billingWarning).toBe(false)
    for (const choices of [[option, other.option], [other.option]]) {
      const patch = buildNodeModelChangePatch({ node, nodes: [source, node], edges: [edge], modelOptions: choices,
        value: other.option.value, vendor: other.option.vendor })
      expect(patch.meta.modelKey).toBe('doubao-native-image/' + id)
      expect(patch.meta.native_background).toBeUndefined()
      expect(patch.meta.archetype).toMatchObject({ modeId: 'image_edit' })
      expect(doubaoMediaNotices({ ...node, ...patch }).billingWarning).toBe(true)
      const { request } = buildCatalogTaskRequest({ ...node, ...patch }, { references: { referenceImages: [source.result.url] } })
      expect(request.kind).toBe('image_edit')
      expect(taskTemplateParams(request)).toMatchObject({ reference_images: [source.result.url], native_aspect_ratio: 'auto' })
      expect(other.controls.map(control => control.key)).toEqual(['native_aspect_ratio'])
    }
    const draft = { ...node, meta: { modelKey: other.option.value, modelVendor: other.option.vendor, referenceImageUrls: [upload] } }
    expect(buildCatalogTaskRequest(draft).request.kind).toBe('image_edit')
  })

  it('reports the actual model from a mismatched Doubao receipt independently of the next selection', () => {
    const { node, option } = setup('image')
    const provenance = { timestamp: 1, provider: 'doubao-native-image', modelKey: option.value, modelVersion: 'Seedream 5.5',
      params: { requestedModelKey: 'doubao-native-image/seedream-4.5' } }
    const result = { id: 'result', type: 'image' as const, createdAt: 1, provenance }
    expect(doubaoMediaNotices({ ...node, result })).toEqual({ billingWarning: false, actualModel: 'Seedream 5.5' })
    for (const change of [{ provider: 'other' }, { params: undefined }, { params: { requestedModelKey: option.value } }, { modelVersion: undefined }]) {
      expect(doubaoMediaNotices({ ...node, result: { ...result, provenance: { ...provenance, ...change } } }).actualModel).toBeUndefined()
    }
  })

  it('only shows a video substitution notice when the two model keys differ', () => {
    const { node } = setup('video')
    const provider = 'doubao-native-video'
    const requestedModelKey = provider + '/seedance-2.0-fast'
    const provenance = { timestamp: 1, provider, modelKey: provider + '/seedance-2.0', modelVersion: 'Seedance 2.0',
      params: { requestedModelKey, requestedModelName: 'Seedance 2.0 Fast' } }
    const result = { id: 'result', type: 'video' as const, createdAt: 1, provenance }
    expect(doubaoMediaNotices({ ...node, result }).actualModel).toBe('Seedance 2.0')
    expect(doubaoMediaNotices({ ...node, result: { ...result, provenance: { ...provenance, modelKey: requestedModelKey } } }).actualModel).toBeUndefined()
  })

  it('shows the returned orientation beside the billed model without changing the next selection', () => {
    const { node, option } = setup('image')
    node.meta.native_aspect_ratio = '4:3'
    const dimensions = { requestedAspectRatio: '16:9', actualAspectRatio: '9:16', actualWidth: 1152, actualHeight: 2047 }
    const params = { ...dimensions, requestedModelKey: 'doubao-native-image/seedream-4.5' }
    const provenance = { timestamp: 1, provider: 'doubao-native-image', modelKey: option.value, modelVersion: 'Seedream 5.5', params }
    const result = { id: 'result', type: 'image' as const, createdAt: 1, provenance }
    expect(doubaoMediaNotices({ ...node, result })).toEqual({
      billingWarning: false, actualModel: 'Seedream 5.5', aspectMismatch: dimensions,
    })
    expect(node.meta.native_aspect_ratio).toBe('4:3')
    for (const change of [{ provider: 'other' }, { params: undefined }, { params: { ...params, requestedAspectRatio: 'auto' } },
      { params: { ...params, actualAspectRatio: '16:9' } }, { params: { ...params, actualHeight: undefined } },
      { params: { ...params, actualWidth: -1 } }, { params: { ...params, actualAspectRatio: 'unknown' } }]) {
      expect(doubaoMediaNotices({ ...node, result: { ...result, provenance: { ...provenance, ...change } } }).aspectMismatch).toBeUndefined()
    }
  })

  it('rejects unresolved, non-image or excess references instead of sending only part of a request', () => {
    const { node, model } = setup('image')
    expect(() => buildCatalogTaskRequest({ ...node, references: ['unresolved-id'] })).toThrow('尚未就绪')
    expect(() => buildCatalogTaskRequest(node, { references: { referenceVideos: ['file:///video.mp4'] } })).toThrow('仅支持图片')
    expect(() => buildCatalogTaskRequest(node, { references: { referenceAudios: ['file:///audio.mp3'] } })).toThrow('仅支持图片')
    const images = Array.from({ length: model.maxReferences! + 1 }, (_, i) => 'file:///image-' + i + '.png')
    expect(() => buildCatalogTaskRequest(node, { references: { referenceImages: images } })).toThrow('最多支持')
  })

  it('offers video attachments before the first wire and preserves wire order, dedup, duration and ratio', () => {
    const { node } = setup('video')
    const nodes = [source, node]
    expect(resolveReferencePanel(node, nodes, []).slots.map(row => [row.kind, row.slot.max])).toEqual([['image', 10], ['video', 1]])
    expect(resolveNodeArraySlots(node.meta).map(slot => slot.accept)).toEqual(['image', 'video'])
    expect(planCanvasAssetReference({ sourceNodeId: source.id, targetNodeId: node.id, nodes, edges: [],
      slotMax: 10, slotMetaKey: 'referenceImageUrls' })).toMatchObject({ ok: true, mode: 'reference' })
    expect(selectConnectionEdgeMode(source, node, [{ ...edge, mode: 'first_frame' }])).toBe('reference')
    expect(validateReferenceEdge(source, node, 'last_frame').ok).toBe(false)
    Object.assign(node.meta, { referenceImageUrls: [upload, source.result.url], native_duration: 6, native_aspect_ratio: '9:16' })
    reconcileAutomaticImageModes(nodes, [edge])
    expect(node.meta.archetype).toMatchObject({ modeId: 'image_to_video' })
    const references = resolveGenerationReferences(node, { nodes, edges: [edge] })
    const { request } = buildCatalogTaskRequest(node, { references })
    expect(request.kind).toBe('image_to_video')
    expect(taskTemplateParams(request)).toMatchObject({ reference_images: [source.result.url, upload],
      native_aspect_ratio: '9:16', native_duration: 6 })
    expect(request.extras?.firstFrameUrl).toBeUndefined()
    node.meta.referenceImageUrls = []
    reconcileAutomaticImageModes(nodes, [])
    expect(buildCatalogTaskRequest(node).request.kind).toBe('text_to_video')
  })

  it('keeps detached video mentions recoverable but sends only the currently wired inputs', () => {
    const { node } = setup('video')
    const prompt = encodeMention(source.result.url) + '海面上升起月亮' + encodeMention(source.result.url)
    node.prompt = prompt
    const nodes = [source, node]
    function project(edges: typeof edge[]) {
      reconcileAutomaticImageModes(nodes, edges)
      const references = resolveGenerationReferences(node, { nodes, edges })
      const missing = disconnectedMentionUrls(node, [], references)
      const { request } = buildCatalogTaskRequest(node, { references })
      return { missing, kind: request.kind, prompt: request.prompt, files: taskTemplateParams(request).reference_images }
    }
    const linked = project([edge])
    expect(linked).toMatchObject({ missing: [], kind: 'image_to_video', files: [source.result.url] })
    expect(project([])).toEqual({ missing: [source.result.url, source.result.url], kind: 'text_to_video', prompt: '海面上升起月亮', files: [] })
    expect(node.prompt).toBe(prompt)
    expect(project([edge])).toEqual(linked)
    node.meta.referenceImageUrls = [source.result.url]
    expect(project([])).toEqual(linked)
  })

  it('does not submit an empty prompt when only disconnected mentions are left', () => {
    const { node } = setup('video')
    node.prompt = encodeMention(source.result.url)
    expect(() => buildCatalogTaskRequest(node)).toThrow('请先写点提示词')
    expect(node.prompt).toBe(encodeMention(source.result.url))
  })

  it('shows legacy first-frame images and clears their stored aliases on removal', () => {
    const { node } = setup('video')
    node.meta.nativeMedia = { id: 'seedance-2.0-fast', modes: ['text_to_video'], maxReferences: 0 }
    node.meta.firstFrameUrl = upload
    reconcileAutomaticImageModes([node], [])
    expect(resolveReferencePanel(node, [node], []).slots[0]?.urls).toEqual([upload])
    expect(taskTemplateParams(buildCatalogTaskRequest(node).request).reference_images).toEqual([upload])
    const { patch } = removePanelReference(node, [node], [], 'referenceImageUrls', upload)
    Object.assign(node, patch)
    reconcileAutomaticImageModes([node], [])
    expect(buildCatalogTaskRequest(node).request.kind).toBe('text_to_video')
  })

  it('rejects overflows and unready or unsupported media without silently falling back to text', () => {
    const menu = { id: 'seedance-2.0-mini', name: 'Seedance 2.0 Mini', model: 'video', ratios: ['auto'], durations: [5] }
    const { node } = setup('video', { video: [{ ...menu, maxReferences: 1 }], image: [] })
    expect(() => buildCatalogTaskRequest(node, { references: { referenceImages: [source.result.url, upload] } })).toThrow('最多支持 1')
    expect(() => buildCatalogTaskRequest(node, { references: { referenceVideos: ['file:///video.mp4'] } })).toThrow('不支持参考视频')
    expect(() => buildCatalogTaskRequest(node, { references: { referenceAudios: ['file:///music.wav'] } })).toThrow('不支持参考音频')
    const pending = resolveGenerationReferences(node, { nodes: [{ ...source, result: undefined }, node], edges: [edge] })
    expect(() => buildCatalogTaskRequest(node, { references: pending })).toThrow('尚未就绪')
    const textOnly = setup('video', { video: [menu], image: [] }).node
    expect(resolveReferencePanel(textOnly, [textOnly], []).slots).toEqual([])
    expect(() => buildCatalogTaskRequest(textOnly, { references: { referenceImages: [upload] } })).toThrow('仅支持文字描述')
  })

  it.each([['2.5', 30, 10], ['2.5 Flash', 10, 5]] as const)('respects %s image, video and audio slots including a shared media limit', (version, images, clips) => {
    const name = 'Seedance ' + version
    const { node } = setup('video', { image: [], video: [{ id: name.toLowerCase().replaceAll(' ', '-'), name, model: 'video',
      ratios: ['auto'], durations: [5], maxReferences: images, maxVideoReferences: clips, maxAudioReferences: clips, maxMediaReferences: clips }] })
    expect(resolveReferencePanel(node, [node], []).slots.map(row => [row.kind, row.slot.max]))
      .toEqual([['image', images], ['video', clips], ['audio', clips]])
    const sound = 'oxlyc-local://asset/project/sound.wav', film = 'oxlyc-local://asset/project/film.mp4'
    node.meta.referenceAudioUrls = [sound]
    reconcileAutomaticImageModes([node], [])
    expect(node.meta.archetype).toMatchObject({ modeId: 'image_to_video' })
    expect(taskTemplateParams(buildCatalogTaskRequest(node).request).reference_audio_urls).toEqual([sound])
    expect(resolveReferencePanel(node, [node], []).slots[1].slot.max).toBe(clips - 1)
    const { request } = buildCatalogTaskRequest(node, { references: { referenceImages: [upload], referenceVideos: [film] } })
    expect(taskTemplateParams(request)).toMatchObject({ reference_images: [upload], reference_video_urls: [film], reference_audio_urls: [sound] })
    const videos = Array.from({ length: clips }, (_, i) => 'file:///' + i + '.mp4')
    expect(() => buildCatalogTaskRequest(node, { references: { referenceVideos: videos } })).toThrow('合计最多')
  })

  it.each(['image', 'video'] as const)('keeps %s account selection separate and rejects unsupported inputs before submitting', kind => {
    const { row, option, node, model } = setup(kind)
    expect(node.meta.archetype).toMatchObject({ modeId: model.modes[0] })
    expect(nativeMediaMappings('doubao', kind).map(mapping => mapping.taskKind)).toEqual(model.modes)
    const account = { key: row.vendorKey, authType: 'none', enabled: true }
    expect(isCatalogVendorConnected(account)).toBe(true)
    expect(isCatalogVendorConnected({ ...account, enabled: false })).toBe(false)
    expect(isCatalogVendorConnected({ ...account, meta: { nativeMedia: { available: false } } })).toBe(false)
    const original = { value: 'custom', label: 'Custom', vendor: 'api' }
    expect(chooseDefaultModelOption([option, original], kind === 'image', kind === 'video')).toBe(original)
    expect(resolveComposerModelOption(node, [{ ...original, value: row.modelKey }], [])).toBeNull()
    expect(resolveUsableModelForNode({ vendor: row.vendorKey, modelKey: row.modelKey, usable: new Set(['api']),
      models: [{ ...row, vendorKey: 'api' }] })).toBeNull()
    expect(() => buildCatalogTaskRequest(node, { references: { lastFrameUrl: 'https://example.invalid/frame.png' } }))
      .toThrow(kind === 'image' ? '仅支持图片' : '尾帧')
    expect(() => buildCatalogTaskRequest({ ...node, meta: { ...node.meta, sourceVideoUrl: 'https://example.invalid/video.mp4' } }))
      .toThrow(kind === 'image' ? '仅支持图片' : '源视频')
  })
})

it('keeps video formatting through reference projection and removes only detached chips', () => {
  const { node } = setup('video')
  const prompt = '  镜头一\n\t  原地  行走 ，\n\n停下。\n'
  expect(buildCatalogTaskRequest({ ...node, prompt }).request.prompt).toBe(prompt)
  const marked = { ...node, prompt: encodeMention(source.result.url) + prompt + encodeMention(upload) }
  const references = resolveGenerationReferences(marked, { nodes: [source, marked], edges: [edge] })
  const { request } = buildCatalogTaskRequest(marked, { references })
  expect(request.prompt).toBe('@image1' + prompt)
  expect(taskTemplateParams(request).reference_images).toEqual([source.result.url])
  expect(buildCatalogTaskRequest({ ...setup('image').node, prompt }).request.prompt).toBe('镜头一\n 原地 行走，\n\n停下。')
})
