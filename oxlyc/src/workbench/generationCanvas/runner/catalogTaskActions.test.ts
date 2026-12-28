import { mapLibtvParamsToSchema } from '../../../../electron/catalog/libtvCli'
import { buildAutomaticComposerModelPatch } from '../nodes/composerModelSelection'
import { describe, expect, it, vi } from 'vitest'
import {
  buildCatalogTaskRequest,
  isRateLimitedPollError,
  isSlowLaneBackend,
  nextPollDelayMs,
  normalizeCatalogTaskResult,
  resolvePollBudget,
  resolvePollIntervalMs,
  runCatalogGenerationTask,
  waitForCatalogTaskResult,
} from './catalogTaskActions'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { canRunGenerationNode } from './generationRunController'
import { MODEL_ARCHETYPES } from '../../../config/modelArchetypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { TaskRequestDto, TaskResultDto } from '../../api/taskApi'
import type { ModelCatalogModelDto, ModelCatalogVendorDto } from '../../api/modelCatalogApi'
import { encodeMention } from '../../assets/promptMentions'
import { CatalogTaskFailure } from './catalogTaskFailure'
import { blockingDiagramUrls } from '../../../../electron/shared/blockingVideoReferences'
import { blockingEditLineArtPrompt } from '../../../../electron/shared/blockingLineArt'
import * as desktop from '../../../desktop/bridge'
import {formatShotBlockingCue} from '../../../../electron/shared/shotBlockingDraft'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

it('submits start and end blocking as text without adding diagram files or mutating the editable video prompt',async()=>{
  const cue={actors:[{name:'林',color:'橙色',position:'入口左侧',facing:'门外'}]}
  const oldLine=formatShotBlockingCue(cue), prompt='人物穿过门厅。\n[素材引用]\n'+oldLine
  const video:GenerationCanvasNode={id:'v',kind:'video',title:'N01',position:{x:0,y:0},prompt,
    meta:{modelKey:'vid',vendor:'asyncv',shotBlockingCueLine:oldLine}}
  const diagram:GenerationCanvasNode={id:'map',kind:'image',title:'站位',position:{x:0,y:0},
    meta:{sceneDraftKey:'shot-blocking:v',blockingForVideoNodeId:'v',shotBlockingCue:cue},
    result:{type:'image',id:'map-file',url:'https://example.invalid/diagram.png',createdAt:12}}
  const runTask=vi.fn(async(_vendor:string,req:TaskRequestDto):Promise<TaskResultDto>=>({id:'r1',kind:req.kind,status:'succeeded',
    assets:[{type:'video',url:'https://example.invalid/out.mp4'}],raw:{}}))
  await runCatalogGenerationTask(video,{blockingCanvasNodes:[video,diagram],runTask})
  const request=runTask.mock.calls[0][1]
  expect(request.prompt).toContain('起止站位（同图）：林（线色：橙色）位于入口左侧，面向门外。')
  expect(request.prompt).not.toContain(oldLine)
  expect(JSON.stringify(request.extras)).not.toContain('diagram.png')
  expect(request.kind).toBe('text_to_video')
  expect(video.prompt).toBe(prompt)
})

function textNode(): GenerationCanvasNode {
  return { id: 'n1', kind: 'text', title: '', position: { x: 0, y: 0 }, meta: { modelKey: 'gpt-x' } }
}

function imageNode(): GenerationCanvasNode {
  return { id: 'n2', kind: 'image', title: '', position: { x: 0, y: 0 }, meta: { modelKey: 'sd' } }
}

describe('optional seed on the canvas request', () => {
  it.each([undefined, null, '', ' '])('does not turn an unset seed %s into fixed zero', seed => {
    expect(buildCatalogTaskRequest({ ...imageNode(), prompt: 'fixture', meta: { modelKey: 'midjourney', vendor: 'apimart', seed } }).request.seed).toBeUndefined()
  })
  it.each([0, 42, 4294967295])('retains an explicitly chosen seed %s', seed => {
    expect(buildCatalogTaskRequest({ ...imageNode(), prompt: 'fixture', meta: { modelKey: 'midjourney', vendor: 'apimart', seed } }).request.seed).toBe(seed)
  })
})

describe('shot blocking image edits', () => {
  const url = 'oxlyc-local://asset/project/final/N09.png'
  const source: GenerationCanvasNode = {
    ...imageNode(), id: 'source', status: 'success', meta: { blockingForVideoNodeId: 'v9', sceneDraftKey: 'shot-blocking:v9' },
    result: { type: 'image', url, id: 'result9', createdAt: 1 },
  }
  const node: GenerationCanvasNode = {
    ...imageNode(), id: 'target', references: [url], prompt: '把柜台旁的人移到门口。', meta: {
      blockingForVideoNodeId: 'v8', sceneDraftKey: 'shot-blocking:v8', blockingBaseImageNodeId: 'source', blockingBaseResultId: 'result9',
      modelKey: 'gpt-image-2.5-sunburst', modelVendor: 'sixhome', archetypeId: 'sixhome-image', archetype: {modeId:'t2i'},
    },
  }
  const videos: GenerationCanvasNode[] = ['v8','v9'].map(id => ({...imageNode(), id, kind:'video'}))
  const options = {blockingCanvasNodes: [node, ...videos, source], blockingDiagramUrls: [url]}
  it('selects image_edit and sends only the selected previous shot and short spatial change', () => {
    const { request } = buildCatalogTaskRequest(node, options)
    expect(request).toMatchObject({kind:'image_edit', prompt:blockingEditLineArtPrompt(node.prompt!), extras:{shotBlockingWhiteBase:true,
      referenceImageUrls:[url], referenceImages:[url], archetypeInput:{reference_image_urls:[url]},
    }})
  })
  it('keeps ordinary edits on their original transparency and prompt even with a stale node flag', () => {
    const plain = {...node,meta:{modelVendor:'sixhome',modelKey:'gpt-image-2.5-sunburst',referenceImageUrls:[url],
      archetype:{id:'sixhome-image',modeId:'i2i'},shotBlockingWhiteBase:true}}
    const {request} = buildCatalogTaskRequest(plain)
    expect(request.prompt).toBe(node.prompt)
    expect(request.extras?.shotBlockingWhiteBase).toBeUndefined()
  })
  it('keeps the selected file when the source gains a different current image or is removed', () => {
    const other = {...source.result!,id:'new-version',url:'oxlyc-local://asset/project/final/new.png'}
    const previous = {...source,status:'running' as const,result:other,history:[source.result!]}
    for (const items of [[node,...videos,previous], [node,...videos]]) {
      const {request}=buildCatalogTaskRequest(node,{blockingCanvasNodes:items})
      expect(request).toMatchObject({kind:'image_edit',extras:{referenceImageUrls:[url]}})
    }
  })
  it('uses the manually chosen Gemini reference outside the original shot binding', () => {
    const manual='oxlyc-local://asset/project/alternate.png'
    const target={...node,references:[manual],meta:{...node.meta,modelKey:'gemini-3.0',blockingBaseImageNodeId:undefined}}
    expect(buildCatalogTaskRequest(target,{...options}).request).toMatchObject({
      kind:'image_edit',extras:{modelKey:'gemini-3.0',referenceImageUrls:[manual]},
    })
    expect(buildCatalogTaskRequest(node,{...options,references:{orderedReferenceImages:[manual,url]}}).request.extras?.referenceImageUrls).toEqual([manual,url])
  })
  it('rejects self and cyclic source relationships before a paid task', () => {
    expect(()=>buildCatalogTaskRequest({...node,meta:{...node.meta,blockingBaseImageNodeId:node.id}},options)).toThrow('同场')
    expect(()=>buildCatalogTaskRequest(node,{...options,blockingCanvasNodes:[node,...videos,
      {...source,meta:{...source.meta,blockingBaseImageNodeId:node.id}}]})).toThrow('循环')
  })
  it('checks the adopted delivery with the host before using the pinned historical image in a manual paid edit', async () => {
    const adoptedId = 'shot-' + 'a'.repeat(64)
    const historical = {...source.result!, id:adoptedId+'-1', taskId:'2168', model:'gpt-image-2.5-sunburst'}
    const target = {...node, meta:{...node.meta, blockingBaseResultId:historical.id, blockingBaseAdoptedDeliveryId:adoptedId}}
    const manual = {...historical, id:'newer-manual-result', taskId:'other', model:'gemini-3.0', url:'oxlyc-local://asset/project/manual.png'}
    const previous = {...source, result:manual, history:[manual,historical]}
    const runTask = vi.fn(async (_vendor: string, request: TaskRequestDto): Promise<TaskResultDto> => ({
      id:'fixture',kind:request.kind,status:'succeeded',assets:[{type:'image',url:'oxlyc-local://asset/project/edited.png'}],raw:{},
    }))
    const inputs = {...options,blockingCanvasNodes:[target,...videos,previous],
      origin:{projectId:'project',canvasId:'02A',sceneName:'02A',nodeTitle:target.title},runTask,
      listCatalogModels:async ():Promise<ModelCatalogModelDto[]> => [{ vendorKey:'sixhome', modelKey:'gpt-image-2.5-sunburst',
        kind:'image', labelZh:'Sunburst', enabled:true, imageTaskKinds:['image_edit'], createdAt:'', updatedAt:'' }]}
    const getBridge = vi.spyOn(desktop,'getDesktopBridge').mockReturnValue(null)
    try {
      expect(()=>buildCatalogTaskRequest(target,inputs)).toThrow()
      await expect(runCatalogGenerationTask(target,inputs)).rejects.toThrow('核对')
      const validate = vi.fn().mockRejectedValueOnce(new Error('交付记录未采用')).mockResolvedValueOnce(manual).mockResolvedValue(historical)
      getBridge.mockReturnValue({capability:{validateAdoptedShotBase:validate}} as unknown as ReturnType<typeof desktop.getDesktopBridge>)
      await expect(runCatalogGenerationTask(target,inputs)).rejects.toThrow('交付记录未采用')
      await expect(runCatalogGenerationTask(target,inputs)).rejects.toThrow()
      expect(runTask).not.toHaveBeenCalled()
      await runCatalogGenerationTask(target,inputs)
      expect(validate).toHaveBeenLastCalledWith('project','02A','v9',previous.id,adoptedId)
      expect(runTask).toHaveBeenCalledExactlyOnceWith('sixhome',expect.objectContaining({kind:'image_edit',extras:expect.objectContaining({
        referenceImages:[historical.url],referenceImageUrls:[historical.url],
      })}))
      expect(previous.result.url).toBe(manual.url)
    } finally { getBridge.mockRestore() }
  })
})

describe('saved video prompts containing asset-card links', () => {
  const root = 'oxlyc-local://asset/project/'
  const name = '雨中展馆'
  const sceneId = 'drama-scene-' + encodeURIComponent(name), charId = 'drama-character-' + encodeURIComponent('演员')
  const card = (id: string, name: string, imageUrl?: string) =>
    ({ id, name, imageUrl, category: 'scene' as const, sceneIds: [], canvasIds: [], aliases: [] })
  const pinned = root + '媒体/old%20version.png'
  const scene = root + 'working/scene.png', actor = root + 'working/actor.png'
  const prompt = '@[asset:' + root + sceneId + '] @[asset:' + pinned + '] ' + encodeMention(root + charId) + ' ' + encodeMention(root + sceneId)
  const options = { videoCards: [card(sceneId, name, scene), card(charId, '演员', actor)],
    origin: { projectId: 'project', canvasId: '', sceneName: '', nodeTitle: '' } }
  it('keeps a pinned file between two card identities in its original order, without incoming image edges', () => {
    const shot = { ...sixhomeVideoNode(), prompt }
    const { request } = buildCatalogTaskRequest(shot, { ...options, references: { referenceVideos: ['https://example.org/unrelated.mp4'] } })
    expect(request.prompt).toBe('@图1 @图2 @图3 @图1')
    expect(request.extras?.referenceImages).toEqual([scene, pinned, actor])
    expect(Object.values(request.extras!.archetypeInput as object)).toContainEqual([scene, pinned, actor])
    expect(shot.prompt).toBe(prompt)
  })
  it('resolves placeholder uploads without duplicating them and keeps the slot order', () => {
    const shot = sixhomeVideoNode()
    shot.meta = { ...shot.meta, referenceImageUrls: [pinned, root + sceneId] }
    const { request } = buildCatalogTaskRequest({ ...shot, prompt }, options)
    expect(request.prompt).toBe('@图2 @图1 @图3 @图2')
    expect(request.extras?.referenceImages).toEqual([pinned, scene, actor])
  })
  it('submits the approved look in the saved slot when an old shot contains its former physical file', () => {
    const old = root + '.oxlyc/drama-media/old.png', final = root + '.oxlyc/drama-media/approved.png'
    const cue = '[素材引用]\n' + encodeMention(pinned) + ' 群演；\n' + encodeMention(old) + ' Valeria；'
    const shot = sixhomeVideoNode()
    const id = 'drama-character-valeria', name = 'Valeria Vance'
    const request = buildCatalogTaskRequest({ ...shot, prompt: cue, meta: { ...shot.meta,
      videoAssetBindings: [{ id, name, tag: 'Valeria' }], referenceImageUrls: [pinned, old],
    } }, { origin: options.origin, references: { orderedReferenceImages: [pinned, old] },
      videoCards: [{ ...card(id, name, final), category: 'character', finalImageUrl: final }] }).request
    expect(request.prompt).toBe('[素材引用]\n@图1 群演；\n@图2 Valeria；')
    expect(request.extras?.referenceImages).toEqual([pinned, final])
    expect(Object.values(request.extras!.archetypeInput as object)).toContainEqual([pinned, final])
  })
  it('does not replace an empty pinned card with an unrelated namesake, and guards project and model slots', () => {
    const shot = { ...sixhomeVideoNode(), prompt }
    const request = buildCatalogTaskRequest(shot, { ...options, videoCards: [card(sceneId, name), card('other', name, scene)] }).request
    expect(request.prompt).toBe('雨中展馆 @图1 演员 雨中展馆')
    expect(request.extras?.referenceImages).toEqual([pinned])
    expect(() => buildCatalogTaskRequest(shot, { ...options, origin: { ...options.origin, projectId: 'elsewhere' } })).toThrow('不属于当前项目')
    expect(() => buildCatalogTaskRequest({ ...seedanceVideoNode('first', {}), prompt }, options)).toThrow('参考槽')
  })
  it('sends unavailable legacy cards as readable text without reserving any image slot for them', () => {
    const pending = root + sceneId
    const shot = sixhomeVideoNode()
    const { request } = buildCatalogTaskRequest({ ...shot, prompt, meta: { ...shot.meta,
      referenceImageUrls: [pending, pinned], reference_images: [pending, pinned], image_url: pending, firstFrameUrl: pending, first_frame_url: pending,
      styleReferenceImages: [pending], videoAssetBindings: [{ id: sceneId, imageUrl: pending }],
    } }, { ...options, videoCards: [], references: { orderedReferenceImages: [pending, pinned],
      referenceImageAssets: [{ assetId: sceneId, url: pending }], firstFrameUrl: pending } })
    expect(request.prompt).toBe('雨中展馆 @图1 演员 雨中展馆')
    expect(request.extras?.referenceImages).toEqual([pinned])
    expect(request.extras?.reference_images).toEqual([pinned])
    expect(request.extras?.image_url).toBeUndefined()
    expect(request.extras?.firstFrameUrl).toBeUndefined()
    expect(JSON.stringify(request)).not.toContain(pending)
  })
})

function generatedVideoNode(): GenerationCanvasNode {
  return { id: 'v1', kind: 'video', title: '', position: { x: 0, y: 0 }, meta: { modelKey: 'comfyui-local-video' } }
}

function chatResult(raw: unknown, status: TaskResultDto['status'] = 'succeeded'): TaskResultDto {
  return { id: 'task-1', kind: 'chat', status, assets: [], raw }
}

describe('normalizeCatalogTaskResult — C5 text branch', () => {
  it('extracts OpenAI choices[0].message.content', () => {
    const result = normalizeCatalogTaskResult(chatResult({ choices: [{ message: { content: '  你好世界  ' } }] }), textNode())
    expect(result.type).toBe('text')
    expect(result.text).toBe('你好世界')
    expect(result.url).toBeUndefined()
    expect(result.taskKind).toBe('text')
    expect(result.model).toBe('gpt-x')
  })

  it('extracts OpenAI message.content as array of parts', () => {
    const result = normalizeCatalogTaskResult(
      chatResult({ choices: [{ message: { content: [{ type: 'text', text: 'foo' }, { type: 'text', text: 'bar' }] } }] }),
      textNode(),
    )
    expect(result.text).toBe('foobar')
  })

  it('falls back to Anthropic-style content[].text', () => {
    const result = normalizeCatalogTaskResult(chatResult({ content: [{ type: 'text', text: 'claude says hi' }] }), textNode())
    expect(result.text).toBe('claude says hi')
  })

  it('throws when the chat response carries no text', () => {
    expect(() => normalizeCatalogTaskResult(chatResult({ choices: [{ message: { content: '' } }] }), textNode())).toThrow(
      /没有返回文本/,
    )
  })

  it('throws on a failed text task', () => {
    expect(() => normalizeCatalogTaskResult(chatResult({ error: 'boom' }, 'failed'), textNode())).toThrow()
  })
})

// C2b：认得档案的模型（Seedance）在「首帧」模式下，即便 meta 里残留了上一次「首尾帧」模式放的
// lastFrameUrl，构建出的请求 extras 也不得带 last（M2 互斥发生在传输投影，避免上游 422）。
function seedanceVideoNode(modeId: string, extraMeta: Record<string, unknown>): GenerationCanvasNode {
  return {
    id: 'v1', kind: 'video', title: '', position: { x: 0, y: 0 }, prompt: '一只猫',
    meta: {
      modelKey: 'bytedance/seedance-2', modelVendor: 'kie', vendor: 'kie',
      archetype: { id: 'seedance-2', modeId },
      ...extraMeta,
    },
  }
}

describe('BOT model duration from the canvas through the provider request', () => {
  const schema = { modelKey: 'pixverse-v5.5', modelName: 'Pixverse V5.5', modality: 'video', baseType: 57, properties: {
    duration: { displayName: '生成时长', component: 'singleButton', enum: [5, 8, 10].map(value => ({ value, displayName: value + 's' })), default: 5, originalField: 'duration' },
  }, config: { settings: { text2video: ['duration'] }, generateTypes: { text: 39, image: 40 } } }
  const option = { value: 'pixverse-v5.5', modelKey: 'pixverse-v5.5', label: 'Pixverse V5.5', vendor: 'libtv-live', meta: { libtvSchema: schema } }
  const prompt = '开场接戏\n- 场景：门边。\n素材与声音规则\n逐镜拍摄\n镜头01｜0–3秒\n- 表演：\n她低头。\n镜头02｜3–8秒\n- 表演：\n抬手。\n收尾接戏\n- 本段变化：无'
  const node: GenerationCanvasNode = { id: 'unit', kind: 'video', title: '退信', position: { x: 0, y: 0 }, prompt,
    meta: { duration: 8, crewKey: 'scope', crewItemId: 'unit:G1', crewSourcePrompt: prompt } }
  const selected = () => ({ ...node, ...buildAutomaticComposerModelPatch(node, option, [option], [node], []) })
  it('chooses the authored eight seconds on the first automatic Pixverse selection and sends that exact setting', () => {
    const video = selected()
    expect(Number(video.meta.duration)).toBe(8)
    const { request } = buildCatalogTaskRequest(video)
    expect(Number(request.extras?.duration)).toBe(8)
    expect(mapLibtvParamsToSchema({ duration: Number(request.extras?.duration) }, schema, 'video', 'text2video').settings?.duration).toBe(8)
    expect(request.prompt).toContain('镜头02｜3–8秒')
    expect(request.extras).not.toHaveProperty('crewSourcePrompt')
    expect(Object.keys(request.extras ?? {}).some(key => key.startsWith('crew'))).toBe(false)
    expect(node.meta).not.toHaveProperty('modelKey')
  })
  it('requires each declared bound picture in the current model slots and checks the exact first-frame file', () => {
    const url = 'https://example.test/room.png'
    const reference = '- @[asset:' + encodeURIComponent(url) + '] 门边：夜间的门口。'
    const target = { ...seedanceVideoNode('omni', { ...node.meta, duration: 8 }), prompt: prompt.replace('素材与声音规则',
      '素材与声音规则\n' + reference + '\n- 声音规则：保留现场声。') }
    expect(() => buildCatalogTaskRequest(target)).toThrow(/门边.*参考槽/u)
    const expected = buildCatalogTaskRequest(target, { references: { referenceImages: [url] } }).request
    expect(expected.extras?.archetypeInput).toMatchObject({ reference_image_urls: [url] })
    expect(expected.prompt).toContain('@image1')
    const first = { ...target, prompt: target.prompt.replace('镜头01｜0–3秒', '镜头01｜0–3秒\n- 首帧素材：门边（已绑定）') }
    expect(() => buildCatalogTaskRequest(first, { references: { referenceImages: [url] } })).toThrow(/门边.*首帧槽/u)
    const withFrame = { ...first, meta: { ...first.meta, archetype: { id: 'seedance-2', modeId: 'first' } } }
    expect(() => buildCatalogTaskRequest(withFrame, { references: { firstFrameUrl: 'https://example.test/other.png' } })).toThrow(/首帧/u)
    expect(buildCatalogTaskRequest(withFrame, { references: { firstFrameUrl: url } }).request.extras?.firstFrameUrl).toBe(url)
  })
  it.each(['3–8秒', '3–7秒', '4–8秒'])('keeps a selected 5s even when the last shot reads %s', timing => {
    const video = selected()
    const manual = { ...video, prompt: prompt.replace('3–8秒', timing), meta: { ...video.meta, duration: 5 } }
    const { request } = buildCatalogTaskRequest(manual)
    expect(request.prompt).toBe(manual.prompt)
    expect(request.extras?.duration).toBe(5)
    expect(mapLibtvParamsToSchema({ duration: request.extras?.duration }, schema, 'video', 'text2video').settings?.duration).toBe(5)
  })

  it.each([4, 20, 25])('submits the chosen %is for a 21s storyboard without changing the shot clock', async duration => {
    const storyboard = prompt.replace('3–8秒', '3–21秒')
    const video = { ...node, title: '退信（21秒）', prompt: storyboard, meta: {
      ...node.meta, crewSourcePrompt: storyboard, crewAuthoredDuration: 21, videoDurationFromTitle: false,
      modelKey: 'bytedance/seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 't2v' }, duration,
    } }
    const runTask = vi.fn(async (_vendor: string, request: TaskRequestDto): Promise<TaskResultDto> => ({
      id: 'video', kind: request.kind, status: 'succeeded', assets: [{ type: 'video', url: 'https://example.invalid/out.mp4' }], raw: {},
    }))
    await runCatalogGenerationTask(video, { runTask })
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(runTask.mock.calls[0][1]).toMatchObject({ prompt: storyboard, extras: { duration } })
    expect(video.meta.duration).toBe(duration)
    expect(video.prompt).toBe(storyboard)
  })

  it('honors the duration range of the selected video variant', () => {
    const video = { ...node, meta: { ...node.meta, modelKey: 'viduq3', modelVendor: 'apimart',
      archetype: { id: 'vidu-q3', modeId: 'ref', variantId: 'mix' }, duration: 1 } }
    const { request } = buildCatalogTaskRequest(video, { references: { referenceImages: ['https://example.test/frame.png'] } })
    expect(request.extras?.duration).toBe(1)
  })
})

// 回归锁（分镜参考链路确诊 2026-06-14）：角色卡(已生成 url) --character_ref 边--> Seedance omni 镜头，
// 经 resolveGenerationReferences → buildCatalogTaskRequest，角色图必须以**参考图数组**送达
// （reference_image_urls，全片身份参考），而不是被塞成 first_frame_url（只当第一帧→后面跑偏没角色）。
describe('分镜参考投递：character_ref 边 → omni 镜头 → 角色图进 reference_image_urls', () => {
  const charNode = (): GenerationCanvasNode => ({
    id: 'c1', kind: 'image', title: '林夏', position: { x: 0, y: 0 }, prompt: '',
    meta: { modelKey: 'gpt-image-2' }, result: { id: 'r', type: 'image', url: 'oxlyc-local://char.png', createdAt: 0 },
  })
  const shotOmni = (): GenerationCanvasNode => ({
    id: 'v1', kind: 'video', title: '镜头1', position: { x: 0, y: 0 }, prompt: '男孩说话',
    meta: { modelKey: 'bytedance/seedance-2', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'seedance-2', modeId: 'omni' } },
  })
  const edge = { id: 'e', source: 'c1', target: 'v1', mode: 'character_ref' as const }

  it('omni：角色图落 reference_image_urls，不落 first_frame_url', () => {
    const shot = shotOmni()
    const references = resolveGenerationReferences(shot, { nodes: [charNode(), shot], edges: [edge] })
    const ai = buildCatalogTaskRequest(shot, { references }).request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.reference_image_urls).toEqual(['oxlyc-local://char.png'])
    expect(ai.first_frame_url).toBeUndefined()
  })

  it('上游角色未生成（无 url）→ 参考为空（应由 canRunGenerationNode 拦下裸跑）', () => {
    const char = { ...charNode(), result: undefined }
    const shot = shotOmni()
    const references = resolveGenerationReferences(shot, { nodes: [char, shot], edges: [edge] })
    expect(references.referenceImages).toEqual([])
  })
})

// ★最高风险铁律（audit 2026-06-16）：数组参考收口到有序边后，N 张图经 character_ref 边 → Seedance omni
// 必须照样按 **order 顺序** 把图塞进 reference_image_urls（保 character1..N）。这是「绝不弄坏现有数组参考生成」的回归锁。
describe('数组参考有序收口：多张 character_ref 边 → omni 镜头 → image_urls 按 order', () => {
  const img = (id: string, url: string): GenerationCanvasNode => ({
    id, kind: 'image', title: id, position: { x: 0, y: 0 }, prompt: '',
    meta: { modelKey: 'gpt-image-2' }, result: { id: `${id}-r`, type: 'image', url, createdAt: 0 },
  })
  const shotOmni = (): GenerationCanvasNode => ({
    id: 'v1', kind: 'video', title: '镜头1', position: { x: 0, y: 0 }, prompt: '三人同框',
    meta: { modelKey: 'bytedance/seedance-2', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'seedance-2', modeId: 'omni' } },
  })

  it('三条边按 order 0,1,2 → reference_image_urls = [a,b,c]（顺序稳定，不靠 edges 数组序）', () => {
    const a = img('a', 'oxlyc-local://a.png')
    const b = img('b', 'oxlyc-local://b.png')
    const c = img('c', 'oxlyc-local://c.png')
    const shot = shotOmni()
    // 故意把 edges 数组打乱（order 才是真相源）：
    const edges = [
      { id: 'ec', source: 'c', target: 'v1', mode: 'character_ref' as const, order: 2 },
      { id: 'ea', source: 'a', target: 'v1', mode: 'character_ref' as const, order: 0 },
      { id: 'eb', source: 'b', target: 'v1', mode: 'character_ref' as const, order: 1 },
    ]
    const references = resolveGenerationReferences(shot, { nodes: [a, b, c, shot], edges })
    const ai = buildCatalogTaskRequest(shot, { references }).request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.reference_image_urls).toEqual(['oxlyc-local://a.png', 'oxlyc-local://b.png', 'oxlyc-local://c.png'])
  })
})

// @ 标签按档案可配（2026-10-31 真机实测）：6home 线上**校验**提示词里的 @ 引用，只认 @图N / @音频N。
// 投影成英文 kind（@imageN / @audioN）会被上游直接拒（"提示词中的 @ 引用无效，请检查参考图"）。
// 其余档案一律沿用英文 kind——既有行为一个字不变。
function sixhomeVideoNode(): GenerationCanvasNode {
  return {
    id: 'v6', kind: 'video', title: '', position: { x: 0, y: 0 },
    prompt: `${encodeMention('oxlyc-local://ref.png')} 拿着道具走`,
    meta: {
      modelKey: 'sixhome', modelVendor: 'sixhome', vendor: 'sixhome',
      archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' },
    },
  }
}

describe('direct video submission with a saved logical card', () => {
  const origin = { projectId: 'project', canvasId: '12A', sceneName: '12A', nodeTitle: 'N33' }
  const name = '场馆医疗区', id = 'scene-20-medical'
  const scene = 'oxlyc-local://asset/project/12A/medical.png'
  const library = 'oxlyc-local://asset/project/library/medical.png'
  const actor = 'oxlyc-local://asset/project/library/actor.png'
  const voice = 'oxlyc-local://asset/project/library/voice.mp3'
  const card = { id, name, imageUrl: library, imageVersionId: 'version-23', category: 'scene' as const, aliases: [], sceneIds: ['20'], canvasIds: [] }
  const mention = (assetId = id, project = 'project') => encodeMention(buildDramaCardReference(project, assetId, name))
  const shot = { ...sixhomeVideoNode(), prompt: `[素材引用]\n${encodeMention(actor)}\n${mention()}\n${encodeMention(voice)}\n[正文]\n医疗区内。` }
  const local: GenerationCanvasNode = { ...imageNode(), title: name, result: { id: 'result', type: 'image', url: scene, createdAt: 1 } }

  it('uses the captured source canvas even after switching, retaining real actor/audio slots and the authored card', () => {
    const previous = useProjectCanvasStore.getState()
    useProjectCanvasStore.setState({ projectId: origin.projectId, activeCanvasId: '14A', canvases: [
      { id: '12A', name: '12A', createdAt: 0, updatedAt: 0, snapshot: { nodes: [shot, local], edges: [], groups: [] } },
    ] })
    try {
      const request = buildCatalogTaskRequest(shot, { origin, videoCards: [card] }).request
      expect(request.extras?.referenceImages).toEqual([actor, scene])
      expect(request.extras?.archetypeInput).toMatchObject({ reference_image_urls: [actor, scene] })
      expect(request.prompt).toContain('@图1\n@图2\n@音频1')
      expect(shot.prompt).toContain(mention())
    } finally { useProjectCanvasStore.setState(previous) }
  })

  it('stops on ambiguous local images; a pending node reserves the name and an available local file wins', async () => {
    const other = { ...local, id: 'other', result: { ...local.result!, url: scene.replace('medical.png', 'alternative.png') } }
    const pending = { ...local, id: 'pending', result: undefined }
    const runTask = vi.fn()
    await expect(runCatalogGenerationTask(shot, { origin, videoCards: [card], blockingCanvasNodes: [local, other], runTask })).rejects.toThrow('多张名为「场馆医疗区」')
    expect(runTask).not.toHaveBeenCalled()
    const waiting = buildCatalogTaskRequest(shot, { origin, videoCards: [card], blockingCanvasNodes: [pending] }).request
    expect(waiting.prompt).toContain('@图1\n场馆医疗区\n@音频1')
    expect(waiting.extras?.referenceImages).toEqual([actor])
    const duplicate = { ...local, id: 'duplicate' }
    expect(buildCatalogTaskRequest(shot, { origin, videoCards: [card], blockingCanvasNodes: [local, pending, duplicate] })
      .request.extras?.referenceImages).toEqual([actor, scene])
    const pinned = { ...shot, meta: { ...shot.meta, videoAssetBindings: [
      { id: 'node:12A:other', replacesCardId: id, imageUrl: other.result.url, nodeId: other.id, canvasId: '12A' },
    ] } }
    expect(buildCatalogTaskRequest(pinned, { origin, videoCards: [card], blockingCanvasNodes: [local, other] })
      .request.extras?.referenceImages).toEqual([actor, other.result.url])
  })

  it('reads sibling files from the captured project on direct submission', () => {
    const previous = useProjectCanvasStore.getState()
    const canvas = (id: string, nodes: GenerationCanvasNode[]) => ({ id, name: id, createdAt: 0, updatedAt: 0, snapshot: { nodes, edges: [], groups: [] } })
    useProjectCanvasStore.setState({ projectId: origin.projectId, activeCanvasId: 'different',
      canvases: [canvas(origin.canvasId, [shot]), canvas('other', [local])] })
    try {
      const request = buildCatalogTaskRequest(shot, { origin, videoCards: [] }).request
      expect(request.extras?.referenceImages).toEqual([actor, scene])
      expect(request.prompt).toContain('@图1\n@图2\n@音频1')
      useProjectCanvasStore.setState({ projectId: 'foreign' })
      expect(buildCatalogTaskRequest(shot, { origin, videoCards: [] }).request.extras?.referenceImages).toEqual([actor])
    } finally { useProjectCanvasStore.setState(previous) }
  })

  it('checks the direct source again before sending, even before background cleanup runs', () => {
    const base = sixhomeVideoNode()
    const binding = { name, canvasId: 'other', nodeId: local.id, url: scene, ordinal: 0, addedName: true }
    const linked = { ...base, prompt: encodeMention(scene) + ' 入场', meta: { ...base.meta,
      magicReferenceBindings: [binding], referenceImageUrls: [scene] } }
    const send = (nodes: GenerationCanvasNode[]) => buildCatalogTaskRequest(linked, { origin, otherCanvases: [{ id: 'other', nodes }] })
    expect(send([local]).request.extras?.referenceImages).toEqual([scene])
    expect(() => send([])).toThrow('来源已删除或更换')
    expect(() => send([{ ...local, result: { ...local.result!, url: actor } }])).toThrow('来源已删除或更换')
    expect(() => send([{ ...local, id: 'same-file-another-node' }])).toThrow('来源已删除或更换')
  })

  it('materializes only the saved plain tag when its bound local node gains an image', () => {
    const userText = '[素材引用]\n@场馆医疗区；@未绑定文字。\n[正文]\n@场馆医疗区'
    const optional = seedanceVideoNode('omni', {})
    const waiting = { ...optional, prompt: userText, meta: { ...optional.meta, videoAssetBindings: [
      { id: 'node:12A:' + local.id, canvasId: '12A', nodeId: local.id, tag: name, name },
    ] } }
    const options = { origin, videoCards: [card], otherCanvases: [{ id: 'other', nodes: [local] }] }
    const pending = buildCatalogTaskRequest(waiting, { ...options, blockingCanvasNodes: [{ ...local, result: undefined }] }).request
    expect(pending.prompt).toContain('场馆医疗区；@未绑定文字。')
    expect(pending.extras?.referenceImages ?? []).toEqual([])
    const ready = buildCatalogTaskRequest(waiting, { ...options, blockingCanvasNodes: [local] }).request
    expect(ready.prompt).toBe('[素材引用]\n@image1；@未绑定文字。\n[正文]\n@场馆医疗区')
    expect(ready.extras?.referenceImages).toEqual([scene])
    expect(waiting.prompt).toBe(userText)
  })

  it('slots a saved extensionless voice by the bound node type', () => {
    const url = 'https://example.test/media/123'
    const sound: GenerationCanvasNode = { ...local, id: 'voice', title: '提示音', kind: 'audio',
      result: { type: 'audio', url, id: 'audio', createdAt: 1 } }
    const optional = seedanceVideoNode('omni', {})
    const target = { ...optional, prompt: '[素材引用]\n参考音：@提示音。', meta: { ...optional.meta,
      videoAssetBindings: [{ id: 'node:12A:voice', canvasId: '12A', nodeId: 'voice', name: '提示音', tag: '提示音' }] } }
    expect(buildCatalogTaskRequest(target, { origin, blockingCanvasNodes: [sound] }).request)
      .toMatchObject({ prompt: '[素材引用]\n参考音：@audio1。', extras: { referenceAudioUrls: [url] } })
  })

  it('blocks a required frame stripped of its logical placeholder and retains a supplied frame', async () => {
    const pending = buildDramaCardReference(origin.projectId, id, name)
    const video = { ...seedanceVideoNode('first', { firstFrameUrl: pending }), prompt: mention() }
    const runTask = vi.fn()
    await expect(runCatalogGenerationTask(video, { origin, videoCards: [], runTask })).rejects.toThrow(/首帧.*至少需要/)
    expect(runTask).not.toHaveBeenCalled()
    expect(buildCatalogTaskRequest(video, { origin, videoCards: [], references: { firstFrameUrl: actor } }).request)
      .toMatchObject({ prompt: name, extras: { firstFrameUrl: actor } })
  })

  it('keeps explicit versions, rejects foreign cards and excludes other projects and blocking diagrams', () => {
    const options = { origin, videoCards: [card], blockingCanvasNodes: [local] }
    expect(buildCatalogTaskRequest({ ...shot, prompt: mention(card.imageVersionId) }, options).request.extras?.referenceImages).toEqual([library])
    expect(() => buildCatalogTaskRequest({ ...shot, prompt: mention(id, 'other-project') }, options)).toThrow('不属于当前项目')
    const foreignFile = { ...local, result: { ...local.result!, url: 'oxlyc-local://asset/another/medical.png' } }
    const otherDiagram = { ...local, meta: { sceneDraftKey: 'shot-blocking:other-shot', blockingForVideoNodeId: 'other-shot' } }
    expect(buildCatalogTaskRequest(shot, { ...options, blockingCanvasNodes: [foreignFile, otherDiagram] }).request.extras?.referenceImages).toEqual([actor, library])
  })
})

describe('@ 提及标签按档案投影（6home 用 @图N，其余档案沿用 @imageN）', () => {
  it.each(['【资产引用】','[图片参考]','### Image References',''])('sends the real drawing at the end of %s without leaking into the script', label => {
    const actor='https://fixtures.example/actor.png'
    const url='https://fixtures.example/drawing.png'
    const script='[剧本原文]\n布琳回到工具台。'
    const prompt=label ? [label,encodeMention(actor)+' 布琳','',script].join('\n') : script
    const video={...sixhomeVideoNode(),prompt}
    video.meta={...video.meta,shotBlockingReferenceMentions:true}
    const image={...imageNode(),result:{id:'f',type:'image' as const,url},
      meta:{sceneDraftKey:'shot-blocking:'+video.id,blockingForVideoNodeId:video.id}}
    const nodes=[video,image]
    const references=resolveGenerationReferences(video,{nodes,edges:[{id:'e',source:image.id,target:video.id,mode:'character_ref',viaPromptReference:true}]})
    const {request}=buildCatalogTaskRequest(video,{blockingCanvasNodes:nodes,references})
    const intro='【人物站位参考图｜严禁入镜】\n'
    expect(request.prompt.split(intro)).toHaveLength(2)
    expect(request.prompt).toContain(label?label+'\n@图1 布琳\n\n'+intro+'@图2 这是人物站位参考图':script+'\n\n'+intro+'@图1 这是人物站位参考图')
    expect(request.extras?.archetypeInput).toMatchObject({reference_image_urls:label?[actor,url]:[url]})
    if (label) expect(request.prompt.endsWith('\n\n'+script)).toBe(true)
    expect(video.prompt).toBe(prompt)
  })

  it('keeps the diagram in the media slots and the actual blocking inside scene continuity', () => {
    const cue = { actors: [{ name: '赫尔姆', color: '浅红', position: '库门旁', endPosition: '工具台短边' }] }
    const line = formatShotBlockingCue(cue)
    const prompt = ['[素材引用]', line, '[场景与动作连续性]', '开场状态｜门口还空着。', '空间与朝向｜篮子靠工具台。',
      '动作连续性｜赫尔姆过门扶瓶。', '结束状态｜奶嘴含稳。', '[剧本原文]', '正片原文。'].join('\n')
    const video = { ...sixhomeVideoNode(), prompt }
    video.meta = { ...video.meta, shotBlockingReferenceMentions: true, shotBlockingCueLine: line }
    const result = { id: 'diagram', type: 'image' as const, url: 'https://fixtures.example/single.png', shotBlockingCue: cue }
    const image = { ...imageNode(), result, meta: { sceneDraftKey: 'shot-blocking:' + video.id, blockingForVideoNodeId: video.id, shotBlockingCue: cue } }
    const edges = [{ id: 'edge', source: image.id, target: video.id, mode: 'character_ref' as const, viaPromptReference: true }]
    const nodes = [video,image]
    const references = resolveGenerationReferences(video,{nodes,edges})
    const request = buildCatalogTaskRequest(video,{blockingCanvasNodes:nodes,references}).request
    expect(request.extras?.archetypeInput).toMatchObject({reference_image_urls:[result.url]})
    expect(request.prompt).toContain('@图1 这是人物站位参考图（开场与结尾）。仅参考人物的相对位置、朝向和走位。严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。浅红＝赫尔姆。')
    expect(request.prompt).toContain('开场状态｜门口还空着。\n空间与朝向｜篮子靠工具台。按各自出场时点，赫尔姆在库门旁。')
    expect(request.prompt).toContain('结束状态｜奶嘴含稳。赫尔姆在工具台短边。\n[剧本原文]\n正片原文。')
    expect(request.prompt.match(/最终视频中不得出现/g)).toHaveLength(1)
    expect(request.prompt).not.toMatch(/本镜站位|起止站位（同图）|线色：/)
    expect(video.prompt).toBe(prompt)
  })

  it('sends opted-in endpoint files for a legacy text-only prompt, preserving a superseded start version', () => {
    const picture=(name:string)=>({id:name,type:'image' as const,url:'https://fixtures.example/'+name+'.png'})
    const video0={...sixhomeVideoNode(),id:'previous'},video={...sixhomeVideoNode(),prompt:'原有镜头正文。'}
    video.meta={...video.meta,shotBlockingReferenceMentions:true,shotBlockingEndpoints:{startVideoId:video0.id,endVideoId:video.id}}
    const start={...imageNode(),id:'start',result:picture('new'),history:[picture('manual')],
      meta:{sceneDraftKey:'shot-blocking:'+video0.id,blockingForVideoNodeId:video0.id}}
    const end={...imageNode(),id:'end',result:{...picture('end'),shotBlockingCue:{actors:[{name:'阿蓝',color:'蓝色',position:'长桌右侧'}]}},references:[picture('old').url],
      meta:{sceneDraftKey:'shot-blocking:'+video.id,blockingForVideoNodeId:video.id,blockingBaseImageNodeId:start.id,blockingBaseResultId:'old'}}
    const edges=[start,end].map(image=>({id:image.id,source:image.id,target:video.id,mode:'character_ref' as const,viaPromptReference:true}))
    function requestFor(target:GenerationCanvasNode,closing:GenerationCanvasNode=end) {
      const nodes=[video0,target,start,closing],references=resolveGenerationReferences(target,{nodes,edges})
      return buildCatalogTaskRequest(target,{blockingCanvasNodes:nodes,references}).request
    }
    expect(canRunGenerationNode(video,{nodes:[video0,video,start,end],edges})).toBe(true)
    const req=requestFor(video)
    expect(req.extras?.archetypeInput).toMatchObject({reference_image_urls:[picture('old').url,end.result.url]})
    expect(req.prompt).toMatch(/@图1 这是人物站位参考图（开场）[^\n]*最终视频中不得出现。/u)
    expect(req.prompt).toMatch(/@图2 这是人物站位参考图（结尾）[^\n]*阿蓝（蓝色线）在长桌右侧/u)
    expect(req.prompt.match(/严禁在视频的任何一帧中展示本图或其局部/gu)).toHaveLength(2)
    expect(req.prompt.match(/长桌右侧/gu)).toHaveLength(1)
    expect(req.extras?.firstFrameUrl).toBeUndefined()
    expect(video.prompt).toBe('原有镜头正文。')
    const moment=requestFor({...video,meta:{...video.meta,shotBlockingEndpoints:{startVideoId:video0.id,endVideoId:null}}})
    expect(moment.extras?.archetypeInput).toMatchObject({reference_image_urls:[picture('old').url,end.result.url]})
    const auto=requestFor({...video,meta:{...video.meta,shotBlockingEndpoints:undefined}})
    expect(auto.extras?.archetypeInput).toMatchObject({reference_image_urls:[picture('old').url,end.result.url]})
    const manual=requestFor({...video,prompt:'[素材引用]\n'+encodeMention(picture('manual').url)})
    expect(manual.extras?.archetypeInput).toMatchObject({reference_image_urls:[picture('manual').url,end.result.url]})
    expect(() => requestFor(video,{...end,result:undefined})).toThrow('起止站位图尚未就绪')
    const ordinary = { ...video, meta: { ...video.meta, shotBlockingReferenceMentions: false, shotBlockingEndpoints: undefined } }
    for (const drawing of [end, { ...end, result: undefined }]) {
      const unassigned = requestFor(ordinary, drawing)
      expect(unassigned.prompt).toBe(ordinary.prompt)
      expect(unassigned.extras?.referenceImages ?? []).toEqual([])
    }
  })
  it.each(['character_ref','reference'] as const)('keeps both historical diagram pins and ordinary material order for %s edges', mode => {
    const file = (name:string) => 'https://fixtures.example/'+name+'.png'
    const asset = (id:string) => ({...imageNode(),id,result:{type:'image' as const,id,url:file(id)}})
    const actor=asset('actor'), manual=asset('manual'), diagram=asset('new-current')
    const source = {...diagram,meta:{blockingForVideoNodeId:'previous'},history:[asset('start').result,asset('end').result]}
    const hand = {...manual,meta:{blockingForVideoNodeId:'other'}}
    const office=file('office')
    const saved = [office,file('start'),actor.result.url,file('end'),file('start')]
    const target = {...sixhomeVideoNode(),prompt:'[素材引用]\n'+saved.map(encodeMention).join('\n')}
    const nodes=[target,actor,source,hand]
    const edges=[{id:'new',source:actor.id,target:target.id,mode,viaPromptReference:true},
      {id:'history',source:source.id,target:target.id,mode},
      {id:'manual',source:hand.id,target:target.id,mode}]
    const references=resolveGenerationReferences(target,{nodes,edges})
    expect(references.firstFrameUrl).toBeUndefined()
    const {request}=buildCatalogTaskRequest(target,{references,blockingCanvasNodes:nodes})
    expect(request.extras?.archetypeInput).toMatchObject({reference_image_urls:[hand.result.url,office,file('start'),actor.result.url,file('end')]})
    expect(request.prompt).toContain('[素材引用]\n@图2\n@图4\n\n【人物站位参考图｜严禁入镜】\n')
    expect(request.prompt.match(/@图\d 这是人物站位参考图/gu)?.sort()).toEqual(['@图1 这是人物站位参考图','@图3 这是人物站位参考图','@图5 这是人物站位参考图'])
    expect(JSON.stringify(request.extras)).not.toContain(source.result.url)
    expect(request.extras?.firstFrameUrl).toBeUndefined()
    expect(request.extras?.lastFrameUrl).toBeUndefined()
    const first={...seedanceVideoNode('first',{}),id:target.id,prompt:'拍摄入场'}
    const locked=resolveGenerationReferences(first,{nodes:[first,hand],edges:[edges[2]]})
    expect(() => buildCatalogTaskRequest(first,{references:locked,blockingCanvasNodes:[first,hand]})).toThrow('普通图片参考槽')
  })
  it('submits each prompt-only actor, set, custom voice and diagram in the authored order with empty graph and slots', () => {
    const png = (name:string) => 'oxlyc-local://asset/p/' + name + '.png'
    const urls = ['office','captain','coach','extra','start','end'].map(png)
    const voice = 'file:///C:/fixture/voice.wav', stray = 'https://example.test/not-selected.png'
    const images = urls.slice(3).map((url,i) => ({...imageNode(),id:'diagram'+i,
      meta:{sceneDraftKey:'shot-blocking:video'+i,blockingForVideoNodeId:'video'+i},result:{id:'r'+i,type:'image' as const,url}}))
    const prompt = [encodeMention(stray),'[素材引用]',...urls.map(encodeMention),encodeMention(voice),encodeMention(urls[4])].join('\n')
    const target = {...sixhomeVideoNode(),prompt}
    const {request} = buildCatalogTaskRequest(target,{blockingCanvasNodes:[target,...images],references:{}})
    expect(request.extras?.archetypeInput).toMatchObject({reference_image_urls:urls,reference_audio_urls:[voice]})
    expect(request.prompt).toMatch(/@图1\n@图2\n@图3\n@音频1\n\n【人物站位参考图｜严禁入镜】\n@图4 这是人物站位参考图[^\n]*\n@图5 这是人物站位参考图[^\n]*\n@图6 这是人物站位参考图/u)
    expect(request.prompt.match(/严禁在视频的任何一帧中展示本图或其局部/gu)).toHaveLength(3)
    expect(request.prompt).not.toContain(stray)
    expect(target.prompt).toBe(prompt)
  })
  it('keeps actor, set and voice order when two spatial drawings are mentioned without graph edges', () => {
    const node = sixhomeVideoNode()
    const [actor,set,start,end] = ['actor','set','走廊 (01)','逆光 02'].map(n => 'oxlyc-local://asset/p/场景/images/'+encodeURIComponent(n)+'.png')
    const prompt = '[素材引用]\n人物 '+encodeMention(actor)+'，场景 '+encodeMention(set)+'；起始 '+encodeMention(start)+'，结束 '+encodeMention(end)+'，再次对位 '+encodeMention(start)+'。\n音色 '+encodeMention('https://cdn/voice.mp3')
    const target = {...node,prompt,meta:{...node.meta,referenceImages:[actor],referenceImageUrls:[set]}}
    const images:GenerationCanvasNode[] = [start,end].map((url,index) => ({...imageNode(),id:'image'+index,
      meta:{sceneDraftKey:'shot-blocking:v'+index,blockingForVideoNodeId:'v'+index},result:{id:'r'+index,type:'image',url}}))
    const {request} = buildCatalogTaskRequest(target,{blockingCanvasNodes:[target,...images],references:{referenceAudios:['https://cdn/voice.mp3']}})
    const expected = [actor,set,start,end]
    expect(request.extras?.referenceImages).toEqual(expected)
    expect(request.extras?.referenceImageUrls).toEqual(expected)
    expect(request.extras?.archetypeInput).toMatchObject({reference_image_urls:expected})
    expect(request.prompt).toContain('人物 @图1，场景 @图2；起始 @图3，结束 @图4，再次对位 @图3。')
    expect(request.prompt.match(/@图\d 这是人物站位参考图/g)).toEqual(['@图3 这是人物站位参考图','@图4 这是人物站位参考图'])
    expect(request.prompt).toContain('音色 @音频1')
    expect(request.prompt).toContain('手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。')
    expect(request.extras?.firstFrameUrl).toBeUndefined()
    expect(request.extras?.lastFrameUrl).toBeUndefined()
    expect(target.prompt).toBe(prompt)
  })

  it('rejects explicit first-frame models and image-slot overflow before submitting a video', () => {
    const url = 'https://cdn.example/diagram.png'
    const options = {blockingDiagramUrls:[url]}
    const prompt = '[素材引用]\n'+encodeMention(url)
    expect(() => buildCatalogTaskRequest({...seedanceVideoNode('first',{}),prompt},options)).toThrow('普通图片参考槽')
    const six = sixhomeVideoNode()
    expect(() => buildCatalogTaskRequest({...six,prompt,meta:{...six.meta,referenceImageUrls:Array.from({length:30},(_,i)=>'https://cdn/'+i+'.png')}},options)).toThrow('参考槽已满')
  })

  it('sends the explicitly mentioned diagram in the asset section and retains a namesake image and audio', () => {
    const board = 'oxlyc-local://asset/project/01A/images/%E7%AB%99%E4%BD%8D.png'
    const real = 'oxlyc-local://asset/project/01B/images/%E7%AB%99%E4%BD%8D.png'
    const node = sixhomeVideoNode()
    const prompt = '[素材引用]\n' + encodeMention(board) + ' 站位 作为NOAH、ADRIAN的站位参考图。\n' +
      '按@站位 ，NOAH在左侧；' + encodeMention(real) + ' 背景；@音频1。'
    const input = {...node,prompt,meta:{...node.meta,verifyVideoCardMentions:true}}
    const options = {references:{referenceImages:[board,real],referenceAudios:['audio.mp3']},blockingDiagramUrls:[board]}
    const { request } = buildCatalogTaskRequest(input,options)
    expect(request.prompt).toContain('NOAH在左侧')
    expect(request.prompt).toContain('@图1')
    expect(request.prompt).toContain('@图2 背景')
    expect(request.prompt).toContain('@音频1')
    expect(request.prompt).not.toContain('@站位')
    expect(request.extras?.referenceImages).toEqual([board,real])
    expect(request.extras?.referenceImageUrls).toEqual([board,real])
    const legacy = buildCatalogTaskRequest(input,{references:options.references}).request
    expect(legacy.extras?.referenceImages).toEqual([real])
    expect(input.prompt).toBe(prompt)
    const clean = {...node,prompt:'本镜站位：NOAH红线位于门左，ADRIAN蓝线位于门右。',meta:{...node.meta,shotBlockingDiagramRefs:[board]}}
    const fresh = buildCatalogTaskRequest(clean,options).request
    expect(fresh.prompt).toBe(clean.prompt)
    expect(fresh.extras?.referenceImages).toEqual([real])
    expect(JSON.stringify(fresh.extras)).not.toContain('shotBlockingDiagramRefs')
    const staleBinding = {...node,prompt:'NOAH在左侧；@图2制服。',meta:{...node.meta,magicReferenceBindings:[
      {name:'站位',url:board,nodeId:'image-id',canvasId:'c1',addedName:true},
      {name:'站位',url:real,nodeId:'image-id',canvasId:'c2',addedName:true}]}}
    const stale = buildCatalogTaskRequest(staleBinding,{...options,
      origin:{projectId:'project',canvasId:'c1',sceneName:'01A',nodeTitle:'N01'},
      blockingDiagramUrls:blockingDiagramUrls([],[{id:'image-id',meta:{blockingForVideoNodeId:node.id}}])}).request
    expect(stale.prompt).toBe('NOAH在左侧；@图1制服。')
    expect(stale.extras?.referenceImages).toEqual([real])
    expect(JSON.stringify(stale.extras)).not.toContain(board)
    expect(() => buildCatalogTaskRequest({...seedanceVideoNode('first',{}),prompt,meta:{...seedanceVideoNode('first',{}).meta,shotBlockingDiagramRefs:[board]}},
      {references:{firstFrameUrl:board}})).toThrow('首帧或尾帧')
  })
  it('removes the fifth (blocking) image from the actual 6home request and preserves team/audio identities', () => {
    const urls = ['rink', 'hero', 'rival', 'puck', 'diagram', 'blue', 'red'].map(name => 'oxlyc-local://' + name + '.png')
    const node = sixhomeVideoNode()
    const prompt = '所有人物站位参考图， ' + encodeMention(urls[4]) + '只作为人物站位不要出现。' +
      encodeMention(urls[5]) + '蓝队。@图7红队。@音频1 解说'
    const target = { ...node, prompt }
    const edges = urls.map((_, order) => ({ id: 'e' + order, source: 'asset-' + order, target: target.id, order }))
    const images: GenerationCanvasNode[] = urls.map((url, order) => ({ ...imageNode(), kind: 'asset', id: 'asset-' + order,
      result: { id: url, type: 'image', url } }))
    const references = resolveGenerationReferences(target, { nodes: [...images, target], edges })
    const request = buildCatalogTaskRequest(target, { references, blockingDiagramUrls: [urls[4]] }).request
    expect(request.prompt).toBe('@图5蓝队。@图6红队。@音频1 解说')
    expect(request.extras?.referenceImages).toEqual(urls.filter(s => s !== urls[4]))
    expect(JSON.stringify(request.extras?.archetypeInput)).not.toContain(urls[4])
    expect(target.prompt).toBe(prompt)
  })

  it('rejects an actual blocking first frame, including positional first/last arrays', () => {
    const options = { references: { firstFrameUrl: 'board.png', referenceImages: ['board.png', 'costume.png'] }, blockingDiagramUrls: ['board.png'] }
    expect(() => buildCatalogTaskRequest(seedanceVideoNode('first', {}), options)).toThrow('首帧或尾帧')
    const kling = { ...seedanceVideoNode('first', {}), meta: { modelKey: 'kling-3.0', vendor: 'kie',
      archetype: { id: 'kling-3.0', modeId: 'i2v' } } }
    expect(() => buildCatalogTaskRequest(kling, options)).toThrow('首帧或尾帧')
  })

  it('protects a production shot image but keeps diagram-generation references intact', () => {
    const actor = 'https://example.com/actor.png'
    const board = 'https://example.com/board.png'
    const node: GenerationCanvasNode = { ...imageNode(), categoryId: 'shots', prompt: '@image1站位，@image2球员',
      meta: { modelKey: 'gpt-image-2', vendor: 'kie', archetype: { id: 'gpt-image-2', modeId: 'i2i' } } }
    const options = { references: { referenceImages: [board, actor] }, blockingDiagramUrls: [board] }
    const shot = buildCatalogTaskRequest(node, options).request
    expect(shot.extras?.referenceImages).toEqual([actor])
    expect(shot.prompt).toContain('@image1球员')
    expect(shot.prompt).not.toContain('白底二维彩色线稿')
    const diagram = buildCatalogTaskRequest({ ...node, meta: { ...node.meta, sceneBlockingSceneId: '01', sceneBlockingSlot: 'B' } }, options)
    expect(diagram.request.extras?.referenceImages).toEqual([board, actor])
    expect(diagram.request.prompt).toContain('场地、背景、建筑和道具按现场布局与比例，用灰黑线勾勒')
  })

  it('recognizes provider aliases of the exact saved image even on old untagged assets, without classifying other versions by title', () => {
    const current = { id: 'live', url: 'https://cdn/live.png' }
    const old = { id: 'old', url: 'oxlyc-local://board.png', providerUrl: 'https://cdn/diagram.png' }
    const node = { id: 'actor', title: '开场站位', result: current, history: [old] }
    const known = blockingDiagramUrls([old.url], [node])
    expect(known).toContain(old.providerUrl)
    expect(known).toContain('actor:old')
    expect(known).not.toContain('actor')
    expect(known).not.toContain(current.url)
  })

  it('6home：参考图投影成 @图1', () => {
    const built = buildCatalogTaskRequest(sixhomeVideoNode(), {
      references: { referenceImages: ['oxlyc-local://ref.png'] },
    })
    expect(built.request.prompt).toContain('@图1')
    expect(built.request.prompt).not.toContain('@image1')
  })

  it('非 6home 档案：仍是 @image1（缺省行为不变）', () => {
    const shot = {
      ...seedanceVideoNode('omni', {}),
      prompt: `${encodeMention('oxlyc-local://ref.png')} 拿着道具走`,
    }
    const built = buildCatalogTaskRequest(shot, {
      references: { referenceImages: ['oxlyc-local://ref.png'] },
    })
    expect(built.request.prompt).toContain('@image1')
    expect(built.request.prompt).not.toContain('@图1')
  })
})

// 2026-11-01 用户实测回归：音频 @ 引用在**发送投影**阶段被当「孤儿 chip」删掉——
// 音频文件照常上传（上传侧读 meta.referenceAudioUrls），但投影侧只喂了**连线**解析结果
// （resolveGenerationReferences 不读 meta 的音频槽）→ 提示词里的 @[asset:...] 标记找不到对应项，
// 被静默删成空串 → 上游收到的提示词里音频引用消失（6home 任务页只剩一行孤立的 @音频1，
// 和画布里「音色参考」后面的位置对不上 = 所见非所发）。
// 修法：@ 投影的视频/音频列表改用与上传侧**同源**的槽位列表（连线在前、上传在后、截到上限）。
describe('@ 投影的音频/视频列表与上传侧同源（上传的音频不再被当孤儿 chip 删掉）', () => {
  const sixhomeWithAudio = (): GenerationCanvasNode => ({
    ...sixhomeVideoNode(),
    prompt: `${encodeMention('oxlyc-local://ref.png')}是男性角色：伊莱.音色参考${encodeMention('oxlyc-local://voice.mp3')}`,
    meta: {
      ...sixhomeVideoNode().meta,
      referenceImageUrls: ['oxlyc-local://ref.png'],
      referenceAudioUrls: ['oxlyc-local://voice.mp3'],
    },
  })

  it('6home：手动上传的音频 → 提示词里保留 @音频1（贴着"音色参考"，与画布一致）', () => {
    const built = buildCatalogTaskRequest(sixhomeWithAudio(), {
      references: { referenceImages: [], referenceAudios: [] },
    })
    expect(built.request.prompt).toContain('.音色参考@音频1')
    expect(built.request.prompt).not.toContain('@audio1')
  })

  it('投影编号与实发数组逐位一致（上传侧 reference_audio_urls[0] 就是 @音频1）', () => {
    const built = buildCatalogTaskRequest(sixhomeWithAudio(), {
      references: { referenceImages: [], referenceAudios: [] },
    })
    const ai = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.reference_audio_urls).toEqual(['oxlyc-local://voice.mp3'])
    expect(built.request.prompt).toContain('@音频1')
  })

  it('连线进来的音频排在上传的音频前面（与上传侧同一顺序 → 编号跟着数组走）', () => {
    const built = buildCatalogTaskRequest(sixhomeWithAudio(), {
      references: { referenceImages: [], referenceAudios: ['oxlyc-local://edge.mp3'] },
    })
    const ai = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.reference_audio_urls).toEqual(['oxlyc-local://edge.mp3', 'oxlyc-local://voice.mp3'])
    // 上传的那条是数组第 2 位 → 提示词里必须是 @音频2（不是 @音频1）：编号与实发数组逐位一致。
    expect(built.request.prompt).toContain('.音色参考@音频2')
  })
})

describe('导演稳定资产标签：生成前绑定为实际 @imageN', () => {  const asset = (id: string, assetId: string, url: string): GenerationCanvasNode => ({
    id, kind: 'image', title: id, position: { x: 0, y: 0 },
    meta: { assetId }, result: { id: `${id}-result`, type: 'image', url, createdAt: 0 },
  })
  const shot = (): GenerationCanvasNode => ({
    id: 'shot', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
    prompt: '当前有效参考素材 / ACTIVE REFERENCES\n@char_hero：主角。',
    meta: {
      modelKey: 'bytedance/seedance-2', modelVendor: 'kie', vendor: 'kie',
      archetype: { id: 'seedance-2', modeId: 'omni' },
      directorReferenceBindings: [{ tag: '@char_hero', assetId: 'asset-hero' }],
    },
  })

  it('按实际参考图顺序把逻辑标签转换为 @imageN', () => {
    const background = asset('background', 'asset-bg', 'oxlyc-local://bg.png')
    const hero = asset('hero', 'asset-hero', 'oxlyc-local://hero.png')
    const video = shot()
    const edges = [
      { id: 'bg-edge', source: background.id, target: video.id, mode: 'style_ref' as const, order: 0 },
      { id: 'hero-edge', source: hero.id, target: video.id, mode: 'character_ref' as const, order: 1 },
    ]
    const references = resolveGenerationReferences(video, { nodes: [background, hero, video], edges })
    const built = buildCatalogTaskRequest(video, { references })
    expect(built.request.prompt).toContain('@image2：主角')
    expect(built.request.prompt).not.toContain('@char_hero')
  })

  it('兼容 PromptEditor 保存的资产 mention，不改资产名并按实际顺序转换', () => {
    const background = asset('background', 'asset-bg', 'oxlyc-local://bg.png')
    const hero = asset('hero', 'asset-hero', 'oxlyc-local://hero.png')
    const video = shot()
    video.prompt = `当前有效参考素材 / ACTIVE REFERENCES\n${encodeMention('oxlyc-local://hero.png')}char_hero：主角。`
    const edges = [
      { id: 'bg-edge', source: background.id, target: video.id, mode: 'style_ref' as const, order: 0 },
      { id: 'hero-edge', source: hero.id, target: video.id, mode: 'character_ref' as const, order: 1 },
    ]
    const references = resolveGenerationReferences(video, { nodes: [background, hero, video], edges })
    const built = buildCatalogTaskRequest(video, { references })
    expect(built.request.prompt).toContain('@image2char_hero：主角')
    expect(built.request.prompt).not.toContain('@[asset:')
  })

  it('逻辑标签与资产 mention 同时重复出现时仍阻止提交', () => {
    const hero = asset('hero', 'asset-hero', 'oxlyc-local://hero.png')
    const video = shot()
    video.prompt = `当前有效参考素材 / ACTIVE REFERENCES\n@char_hero、${encodeMention('oxlyc-local://hero.png')}char_hero。`
    const references = resolveGenerationReferences(video, {
      nodes: [hero, video],
      edges: [{ id: 'hero-edge', source: hero.id, target: video.id, mode: 'character_ref', order: 0 }],
    })
    expect(() => buildCatalogTaskRequest(video, { references })).toThrow(/@char_hero.*恰好出现一次/)
  })

  it('可选参考模式把无图的导演标签作为文字保留，独立图片按原顺序提交', () => {
    const video = shot()
    const file = 'https://example.test/background.png'
    const { request } = buildCatalogTaskRequest(video, { references: { referenceImages: [file] } })
    expect(request.prompt).toContain('char_hero：主角。')
    expect(request.prompt).not.toContain('@char_hero')
    expect(request.extras?.referenceImages).toEqual([file])
    expect(request.extras?.directorReferenceBindings).toBeUndefined()
    expect(buildCatalogTaskRequest(video).request.prompt).toBe(request.prompt)
  })
})

describe('buildCatalogTaskRequest — 档案驱动 input（extras.archetypeInput，M2 互斥）', () => {
  const archetypeInput = (node: GenerationCanvasNode) =>
    buildCatalogTaskRequest(node).request.extras?.archetypeInput as Record<string, unknown>

  it('首帧模式：残留的 lastFrameUrl 不进 archetypeInput（不会触发 §2 坑2 的 422）', () => {
    const ai = archetypeInput(seedanceVideoNode('first', { firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' }))
    expect(ai.first_frame_url).toBe('F.png')
    expect(ai.last_frame_url).toBeUndefined()
  })

  it('首尾帧模式：first + last 两帧都进', () => {
    const ai = archetypeInput(seedanceVideoNode('firstlast', { firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' }))
    expect(ai.first_frame_url).toBe('F.png')
    expect(ai.last_frame_url).toBe('L.png')
  })

  it('全能参考模式：角色图数组进（按序），残留的 firstFrameUrl 不进（互斥含数组）', () => {
    const ai = archetypeInput(seedanceVideoNode('omni', {
      referenceImageUrls: ['c1.png', 'c2.png'],
      referenceVideoUrls: ['v1.mp4'],
      firstFrameUrl: 'stale.png',
    }))
    expect(ai.reference_image_urls).toEqual(['c1.png', 'c2.png'])
    expect(ai.reference_video_urls).toEqual(['v1.mp4'])
    expect(ai.first_frame_url).toBeUndefined()
  })
})

describe('semantic reference prompt projection', () => {
  it('appends style and composition directives with their actual @image indexes', () => {
    const built = buildCatalogTaskRequest(seedanceVideoNode('omni', {}), {
      references: {
        referenceImages: ['style.png', 'layout.png'],
        styleReferenceImages: ['style.png'],
        compositionReferenceImages: ['layout.png'],
      },
    })
    expect(built.request.prompt).toContain('@image1 作为视觉风格参考')
    expect(built.request.prompt).toContain('@image2 作为构图参考')
    expect(built.request.extras?.referenceImages).toEqual(['style.png', 'layout.png'])
  })
})

describe('buildCatalogTaskRequest — 档案 mapping 桶由 transportTaskKind 显式决定（修 omni 误路由）', () => {
  function videoNode(modelKey: string, modeId: string, extra: Record<string, unknown> = {}): GenerationCanvasNode {
    return {
      id: 'r1', kind: 'video', title: '', position: { x: 0, y: 0 }, prompt: 'x',
      // 变体（fast/mini）不改 archetype id —— 仍是 'seedance-2'（变体是正交轴 meta.variantId，非独立档案）。
      meta: { modelKey, modelVendor: 'kie', vendor: 'kie', archetype: { id: modelKey.includes('happyhorse') ? 'happyhorse' : 'seedance-2', modeId }, ...extra },
    }
  }
  it('Seedance omni（无首帧）→ image_to_video，不再误判 text_to_video 撞 HappyHorse mapping', () => {
    expect(buildCatalogTaskRequest(videoNode('bytedance/seedance-2', 'omni', { referenceImageUrls: ['c1'] })).request.kind).toBe('image_to_video')
  })
  it('Seedance 首帧 → image_to_video', () => {
    expect(buildCatalogTaskRequest(videoNode('bytedance/seedance-2', 'first', { firstFrameUrl: 'F' })).request.kind).toBe('image_to_video')
  })
  it('Seedance Fast → 复用 image_to_video 桶', () => {
    expect(buildCatalogTaskRequest(videoNode('bytedance/seedance-2-fast', 'first', { firstFrameUrl: 'F' })).request.kind).toBe('image_to_video')
  })
  it('HappyHorse 任意模式 → text_to_video 桶', () => {
    expect(buildCatalogTaskRequest(videoNode('happyhorse', 't2v')).request.kind).toBe('text_to_video')
    expect(buildCatalogTaskRequest(videoNode('happyhorse', 'i2v', { firstFrameUrl: 'F' })).request.kind).toBe('text_to_video')
  })
})

describe('buildCatalogTaskRequest — ComfyUI 本地 workflow 不吃旧档案 archetype', () => {
  it('只绑定首帧的 Comfy i2v 即便残留 Dreamina archetype，也走 flat firstFrameUrl', () => {
    const node: GenerationCanvasNode = {
      id: 'comfy-i2v',
      kind: 'video',
      title: '',
      position: { x: 0, y: 0 },
      prompt: '一杯咖啡',
      meta: {
        modelKey: 'comfy-wan2-2-5b-t2v-mrvi3py1',
        modelVendor: 'comfyui-local',
        vendor: 'comfyui-local',
        archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal', variantId: 'fast' },
        comfy_width: 1280,
        comfy_height: 704,
        comfy_length: 121,
        comfy_fps: 24,
        comfy_batch_size: 1,
      },
    }
    const built = buildCatalogTaskRequest(node, {
      references: { firstFrameUrl: 'oxlyc-local://asset/first.png' },
    })

    expect(built.vendor).toBe('comfyui-local')
    expect(built.request.kind).toBe('image_to_video')
    expect(built.request.extras?.firstFrameUrl).toBe('oxlyc-local://asset/first.png')
    expect(built.request.extras?.lastFrameUrl).toBeUndefined()
    expect(built.request.extras?.archetypeInput).toBeUndefined()
  })
})

// 根因回归（2026-07-24 群反馈）：档案分支曾让 archetypeInput **独占**参考通道——标准 camelCase 面
// （firstFrameUrl/lastFrameUrl）被丢，参考只剩 kie 键 `input_urls`；而通用中转模板读的是标准键
// （multipart `{{request.params.reference_images}}` / chat `chat_image_parts` / i2v `image_url`），
// → 中转上撞档案名的模型改图不带图被拒（「未开启生图功能」类）、i2v 首帧到不了 wire；接入测试
// （t2i 不吃参考键）却能过。收口后不变量：**标准参考面永远在场，档案投影叠加其上**（两面并存，
// 内置家 body 只引用自家声明键、多出的标准键不进 body → 零影响）。
describe('buildCatalogTaskRequest — 标准参考面与档案投影并存（中转不丢参考）', () => {
  const relayNode = (vendor: string): GenerationCanvasNode => ({
    id: 'relay-i2i',
    kind: 'image',
    title: '',
    position: { x: 0, y: 0 },
    prompt: '把它改成蓝色',
    meta: {
      modelKey: 'gpt-image-2',
      modelVendor: vendor,
      vendor,
      archetype: { id: 'gpt-image-2', modeId: 'i2i' },
    },
  })

  it('中转 vendor：archetypeInput 照常（档案是通用能力面），且标准 referenceImages 同时在场', () => {
    const built = buildCatalogTaskRequest(relayNode('my-relay'), {
      references: { referenceImages: ['oxlyc-local://asset/ref.png'] },
    })
    expect(built.request.kind).toBe('image_edit')
    const archetypeInput = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(archetypeInput.input_urls).toEqual(['oxlyc-local://asset/ref.png'])
    // 关键不变量：标准面不被档案吞——中转 multipart/chat 模板由它派生 reference_images/chat_image_parts。
    expect(built.request.extras?.referenceImages).toEqual(['oxlyc-local://asset/ref.png'])
  })

  it('kie 行为零变化：档案投影仍在（input_urls + kie 模式枚举），标准面并存不进 kie body', () => {
    const built = buildCatalogTaskRequest(relayNode('kie'), {
      references: { referenceImages: ['oxlyc-local://asset/ref.png'] },
    })
    expect(built.request.kind).toBe('image_edit')
    const archetypeInput = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(archetypeInput.input_urls).toEqual(['oxlyc-local://asset/ref.png'])
    expect(archetypeInput.model).toBe('gpt-image-2-image-to-image')
    expect(built.request.extras?.referenceImages).toEqual(['oxlyc-local://asset/ref.png'])
  })

  it('档案图槽上传（meta.referenceImageUrls）同样进标准面；t2i 模式的残留不复活', () => {
    const uploaded: GenerationCanvasNode = {
      id: 'relay-upload', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '改成蓝色调',
      meta: {
        modelKey: 'gpt-image-2', modelVendor: 'y7-mock', vendor: 'y7-mock',
        archetype: { id: 'gpt-image-2', modeId: 'i2i' },
        referenceImageUrls: ['oxlyc-local://asset/up.png'],
      },
    }
    const built = buildCatalogTaskRequest(uploaded, { references: {} })
    expect(built.request.kind).toBe('image_edit')
    // 走查 B 段抓出的第二个吞点：上传住档案槽键，从没进过标准面 → multipart 0 张图被抛。
    expect(built.request.extras?.referenceImages).toEqual(['oxlyc-local://asset/up.png'])
    // t2i 模式（无 image_ref 槽）→ 残留不复活进标准面（否则 chat 回退的 t2i body 会带旧图）。
    const t2i: GenerationCanvasNode = {
      ...uploaded,
      meta: { ...uploaded.meta, archetype: { id: 'gpt-image-2', modeId: 't2i' } },
    }
    expect(buildCatalogTaskRequest(t2i, { references: {} }).request.extras?.referenceImages).toBeUndefined()
  })

  it('档案视频节点的 i2v 首帧：标准 firstFrameUrl 不再被档案分支丢掉（中转 image_url 由它派生）', () => {
    const node: GenerationCanvasNode = {
      id: 'relay-i2v',
      kind: 'video',
      title: '',
      position: { x: 0, y: 0 },
      prompt: '镜头缓慢推近',
      // 首帧模式（真实链路：连 first_frame 边时 useNodeModelAutoSelect 自动切到该模式）。
      meta: { modelKey: 'bytedance/seedance-2', modelVendor: 'my-relay', vendor: 'my-relay', archetype: { id: 'seedance-2', modeId: 'first' } },
    }
    const built = buildCatalogTaskRequest(node, {
      references: { firstFrameUrl: 'oxlyc-local://asset/first.png' },
    })
    expect(built.request.extras?.archetypeInput).toBeTruthy()
    expect(built.request.extras?.firstFrameUrl).toBe('oxlyc-local://asset/first.png')
    // M2 互斥在标准面同样生效：当前模式无尾帧槽 → 标准 lastFrameUrl 不带。
    expect(built.request.extras?.lastFrameUrl).toBeUndefined()
  })
})

// 根因回归（2026-06-08）：断开 kie、连 apimart 后，钉死在 kie 的老节点运行时必须自动迁到
// apimart 的同款模型，而不是抛 `API key missing: kie`。
describe('runCatalogGenerationTask — 断开 kie 后老节点自动迁移到已连接供应商', () => {
  const vendorDto = (key: string, hasApiKey: boolean): ModelCatalogVendorDto => ({ key, name: key, enabled: true, hasApiKey, createdAt: '', updatedAt: '' })
  const apimartSeedream: ModelCatalogModelDto = { modelKey: 'doubao-seedream-4.5', vendorKey: 'apimart', labelZh: 'Seedream 4.5', kind: 'image', enabled: true, meta: { archetypeId: 'seedream' }, createdAt: '', updatedAt: '' }

  const staleKieNode: GenerationCanvasNode = {
    id: 'n1', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '画只猫',
    meta: { modelKey: 'seedream', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'seedream', modeId: 't2i' } },
  }

  function harness() {
    const calls: Array<{ vendor: string; request: TaskRequestDto }> = []
    const options = {
      listCatalogVendors: async () => [vendorDto('apimart', true), vendorDto('kie', false)],
      listCatalogModels: async () => [apimartSeedream],
      runTask: async (vendor: string, request: TaskRequestDto) => {
        calls.push({ vendor, request })
        return { id: 't1', kind: request.kind, status: 'succeeded' as const, assets: [{ type: 'image' as const, url: 'https://x/out.png' }], raw: {} }
      },
    }
    return { calls, options }
  }

  it('请求打到 apimart，modelKey 改写成 doubao-seedream-4.5（不再要 kie 的 key）', async () => {
    const { calls, options } = harness()
    const result = await runCatalogGenerationTask(staleKieNode, options)
    expect(calls).toHaveLength(1)
    expect(calls[0].vendor).toBe('apimart')
    expect(calls[0].request.extras?.modelKey).toBe('doubao-seedream-4.5')
    expect(result.url).toBe('https://x/out.png')
  })

  it('显式选定连接时，同名模型不能接管已断开的任务', async () => {
    const { calls, options } = harness()
    await expect(runCatalogGenerationTask(staleKieNode, { ...options, requireSelectedVendor: true,
      listCatalogModels: async () => [{ ...apimartSeedream, modelKey: 'seedream' }],
    })).rejects.toThrow('请重新选择拆解方式')
    expect(calls).toHaveLength(0)
  })

  it('站位图只提交到所选连接，并用 LibTV 同步模型的实际图片编辑参数', async () => {
    const { calls, options } = harness()
    const modelKey = 'account-image', vendorKey = 'libtv-live', base = 'https://x/base.png'
    const target = { ...staleKieNode, references: [base], meta: { modelKey, modelVendor:vendorKey,
      blockingForVideoNodeId:'video', sceneDraftKey:'shot-blocking:video' } }
    const libtvSchema = { modelKey, modality:'image', config:{generateTypes:{text:true}},
      properties:{modeType:{items:{image2image:[1,2]}}} }
    const row: ModelCatalogModelDto = { ...apimartSeedream, modelKey, vendorKey, meta:{libtvSchema}, imageTaskKinds:['image_edit'] }
    await expect(runCatalogGenerationTask(target, { ...options, listCatalogModels: async () => [{ ...row, vendorKey:'other' }] }))
      .rejects.toThrow('重新选择')
    expect(calls).toHaveLength(0)
    await runCatalogGenerationTask(target, { ...options, listCatalogModels: async () => [row] })
    expect(calls).toMatchObject([{ vendor:'libtv-live', request:{ kind:'image_edit',
      extras:{modelKey, archetypeInput:{libtv_images:[base], modeType:'image2image'}} } }])
  })

  it('连接仍然可用但已移除所选模型时，提交前停止', async () => {
    const { calls, options } = harness()
    await expect(runCatalogGenerationTask(staleKieNode, { ...options, requireSelectedVendor: true,
      listCatalogVendors: async () => [vendorDto('kie', true)],
    })).rejects.toThrow('请重新选择拆解方式')
    expect(calls).toHaveLength(0)
  })

  it('没有任何已连接供应商提供该款 → 抛清晰可行动错误，而非 cryptic key missing', async () => {
    const { options } = harness()
    await expect(
      runCatalogGenerationTask(staleKieNode, { ...options, listCatalogVendors: async () => [vendorDto('kie', false)], listCatalogModels: async () => [] }),
    ).rejects.toThrow(/没有已连接的供应商提供/)
  })
})

describe('runCatalogGenerationTask — 轮询硬超时抛 RecoverableTimeoutError（可找回，非普通失败）', () => {
  const videoNode: GenerationCanvasNode = {
    id: 'v1', kind: 'video', title: '', position: { x: 0, y: 0 }, prompt: '一只猫跑过草地',
    meta: { modelKey: 'vid', vendor: 'asyncv' },
  }

  it('超时抛 RecoverableTimeoutError，detail 带 taskId/vendor/taskKind，且软超时后回报 still-generating', async () => {
    const { isRecoverableTimeoutError } = await import('./recoverableTimeout')
    const phases: string[] = []
    const error = await runCatalogGenerationTask(videoNode, {
      // 首发拿到 taskId、非终态 → 进轮询
      runTask: async (_v, req) => ({ id: 'up-task-9', kind: req.kind, status: 'queued' as const, assets: [], raw: {} }),
      // 始终非终态 → 必定走到硬超时
      fetchTaskResult: async () => ({ vendor: 'asyncv', result: { id: 'up-task-9', kind: 'text_to_video' as const, status: 'queued' as const, assets: [], raw: {} } }),
      pollIntervalMs: 1,
      pollTimeoutMs: 4, // soft=hard=4ms（覆盖时收敛），几个 tick 即超时
      onProgress: (p) => { if (p.phase) phases.push(p.phase) },
    }).catch((e) => e)

    expect(isRecoverableTimeoutError(error)).toBe(true)
    expect((error as import('./recoverableTimeout').RecoverableTimeoutError).detail).toMatchObject({
      taskId: 'up-task-9', vendor: 'asyncv', taskKind: 'text_to_video', modelKey: 'vid',
    })
  })
})

// ★钱安全铁律回归（2026-06-27 用户报「平台冒出很多视频、费用被扣」根因）：
// 付费任务已提交(runTask 成功、拿到 taskId)后，轮询查结果失败【绝不】能冒泡出去触发外层
// runGenerationNode 重试循环——那会重新 runTask 二次扣费(单确认最多 ×3/节点、批量再乘)。
// 查结果是免费的：抖动就免费重试查询；持续失败 → 落 RecoverableTimeoutError(可找回，不重发)。
describe('runCatalogGenerationTask — 轮询查询失败绝不重新提交付费任务（钱安全回归）', () => {
  const videoNode: GenerationCanvasNode = {
    id: 'v1', kind: 'video', title: '', position: { x: 0, y: 0 }, prompt: '一只猫跑过草地',
    meta: { modelKey: 'vid', vendor: 'asyncv' },
  }

  it('轮询期一次网络抖动 → 免费重试查询、付费 runTask 只调一次、最终拿到结果', async () => {
    let submitCount = 0
    let fetchCount = 0
    const result = await runCatalogGenerationTask(videoNode, {
      runTask: async (_v, req) => { submitCount += 1; return { id: 'up-1', kind: req.kind, status: 'queued' as const, assets: [], raw: {} } },
      fetchTaskResult: async () => {
        fetchCount += 1
        if (fetchCount === 1) throw new TypeError('Failed to fetch') // 第一次查结果网络抖动
        return { vendor: 'asyncv', result: { id: 'up-1', kind: 'text_to_video' as const, status: 'succeeded' as const, assets: [{ type: 'video' as const, url: 'https://x/out.mp4' }], raw: {} } }
      },
      pollIntervalMs: 1,
      pollTimeoutMs: 5000, // 充足，确保走的是「重试查询」而非「超时」路径
    })
    expect(submitCount).toBe(1) // ★绝不二次提交付费任务
    expect(result.url).toBe('https://x/out.mp4')
  })

  it('轮询持续失败 → 落 RecoverableTimeoutError（可找回，非重发），runTask 仍只一次', async () => {
    const { isRecoverableTimeoutError } = await import('./recoverableTimeout')
    let submitCount = 0
    const error = await runCatalogGenerationTask(videoNode, {
      runTask: async (_v, req) => { submitCount += 1; return { id: 'up-2', kind: req.kind, status: 'queued' as const, assets: [], raw: {} } },
      fetchTaskResult: async () => { throw new TypeError('Failed to fetch') }, // 查结果一直失败
      pollIntervalMs: 1,
      pollTimeoutMs: 4, // hard=4ms → 几个 tick 即落 recoverable，不重发
    }).catch((e) => e)
    expect(isRecoverableTimeoutError(error)).toBe(true)
    expect(submitCount).toBe(1) // ★持续失败也绝不二次提交
  })

  // 2026-07-31：厂商文档（Seedance 2.0 交付文档 §5.1）要求「查询间隔分散到 3-5 秒以上」+
  // 「429 时指数退避并加入随机抖动」。以前是固定 1500ms、零抖动、429 被空 catch 吞掉照原节奏再敲。
  it('轮询撞 429 → 等待指数退避；不是限流的失败不退避', async () => {
    const waits: number[] = []
    const realSetTimeout = globalThis.setTimeout
    const spy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: () => void, ms?: number) => {
        waits.push(Number(ms))
        return realSetTimeout(fn, 0) // 记录时长但立即触发，测试不真等
      }) as unknown as typeof globalThis.setTimeout)
    try {
      let fetchCount = 0
      const result = await runCatalogGenerationTask(videoNode, {
        runTask: async (_v, req) => ({ id: 'up-3', kind: req.kind, status: 'queued' as const, assets: [], raw: {} }),
        fetchTaskResult: async () => {
          fetchCount += 1
          if (fetchCount <= 2) throw new Error('Provider request failed (HTTP 429) at asyncv: too many requests')
          if (fetchCount === 3) throw new TypeError('Failed to fetch') // 普通抖动 → 退避必须复位
          return { vendor: 'asyncv', result: { id: 'up-3', kind: 'text_to_video' as const, status: 'succeeded' as const, assets: [{ type: 'video' as const, url: 'https://x/o.mp4' }], raw: {} } }
        },
        pollIntervalMs: 100,
        pollRandom: () => 0.5, // 抖动系数恒为 1，只看退避倍数
        pollTimeoutMs: 5000,
      })
      // 100 → 撞 429 → 200 → 再撞 429 → 400 → 普通抖动(复位) → 100
      expect(waits.slice(0, 4)).toEqual([100, 200, 400, 100])
      expect(result.url).toBe('https://x/o.mp4')
    } finally {
      spy.mockRestore()
    }
  })
})

// 轮询节奏三件套（2026-07-31 按厂商文档 §5.1 补）：间隔按后端分档、±30% 抖动、429 指数退避。
describe('轮询节奏 — 间隔分档 / 抖动 / 限流退避', () => {
  it('间隔分档复用慢道判据：视频与本地后端 3s，云图像 1.5s', () => {
    expect(resolvePollIntervalMs('text_to_video', 'volcengine')).toBe(3000)
    expect(resolvePollIntervalMs('image_to_video', 'kie')).toBe(3000)
    expect(resolvePollIntervalMs('text_to_image', 'comfyui-local')).toBe(3000) // 本地后端也是慢道
    expect(resolvePollIntervalMs('text_to_image', 'kie')).toBe(1500) // 秒级云图像不放慢
  })

  it('无限流时只叠 ±30% 抖动，落在 [0.7x, 1.3x] 且不恒等于基准（否则又是同相位齐发）', () => {
    expect(nextPollDelayMs(3000, 0, () => 0)).toBe(2100) // 下界 0.7x
    expect(nextPollDelayMs(3000, 0, () => 1)).toBe(3900) // 上界 1.3x
    expect(nextPollDelayMs(3000, 0, () => 0.5)).toBe(3000) // 中点=基准
  })

  it('429 连击 → 指数退避 2^n，并封顶 30s（久限流不该把间隔滚到分钟级）', () => {
    const noJitter = () => 0.5
    expect(nextPollDelayMs(3000, 1, noJitter)).toBe(6000)
    expect(nextPollDelayMs(3000, 2, noJitter)).toBe(12000)
    expect(nextPollDelayMs(3000, 3, noJitter)).toBe(24000)
    expect(nextPollDelayMs(3000, 4, noJitter)).toBe(30000) // 48000 被封顶
    expect(nextPollDelayMs(3000, 9, () => 1)).toBe(30000) // 抖动也不许突破封顶
  })

  it('限流判定优先信 structured（IPC 穿透的事实），文案兜底，普通失败不误判', () => {
    const structured = (payload: Record<string, unknown>) =>
      'OXLYC_VENDOR_ERR_B64::' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64') + ':: boom'
    expect(isRateLimitedPollError(new Error(structured({ category: 'quota', httpStatus: 429 })))).toBe(true)
    expect(isRateLimitedPollError(new Error(structured({ category: 'server', httpStatus: 502 })))).toBe(false)
    expect(isRateLimitedPollError(new Error('Provider request failed (HTTP 429)'))).toBe(true)
    expect(isRateLimitedPollError(new Error('rate limit exceeded'))).toBe(true)
    expect(isRateLimitedPollError(new TypeError('Failed to fetch'))).toBe(false)
    // 任务 id / 时间戳里恰好含 429 不该被当成限流
    expect(isRateLimitedPollError(new Error('task cgt-20260429-abc failed'))).toBe(false)
  })
})

// 幂等键穿透回归：options.idempotencyKey 必须落进 request.extras.idempotencyKey，
// 否则 electron 侧台账拿不到键、去重失效（= 提交幂等整条链断在最后一跳）。
describe('buildCatalogTaskRequest — idempotencyKey 穿透到 request.extras', () => {
  it('options.idempotencyKey → request.extras.idempotencyKey', () => {
    const node: GenerationCanvasNode = { id: 'n1', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '画只猫', meta: { modelKey: 'gpt-image-2-image-to-image', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'gpt-image-2', modeId: 't2i' } } }
    const built = buildCatalogTaskRequest(node, { idempotencyKey: 'run-abc-123' })
    expect((built.request.extras as Record<string, unknown>).idempotencyKey).toBe('run-abc-123')
    expect((built.request.extras as Record<string, unknown>).deferAssetLocalization).toBe(true)
  })
  it('未给 idempotencyKey → extras 不带该键（无键时 runTask 不介入，向后兼容）', () => {
    const node: GenerationCanvasNode = { id: 'n1', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '画只猫', meta: { modelKey: 'gpt-image-2-image-to-image', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'gpt-image-2', modeId: 't2i' } } }
    const built = buildCatalogTaskRequest(node, {})
    expect((built.request.extras as Record<string, unknown>).idempotencyKey).toBeUndefined()
  })
})

describe('normalizeCatalogTaskResult — image path unaffected', () => {
  it('still returns an image result from an asset', () => {
    const result = normalizeCatalogTaskResult(
      { id: 't2', kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: 'https://x/y.png' }], raw: {} },
      imageNode(),
    )
    expect(result.type).toBe('image')
    expect(result.url).toBe('https://x/y.png')
  })
})

describe('normalizeCatalogTaskResult — generated video duration', () => {
  it('uses localized asset duration before the canvas metadata fallback', () => {
    const node = generatedVideoNode()
    const result = normalizeCatalogTaskResult(
      {
        id: 't-video',
        kind: 'text_to_video',
        status: 'succeeded',
        assets: [{ type: 'video', url: 'oxlyc-local://asset/p/video.mp4', durationSeconds: 3.0625 }],
        raw: {},
      },
      { ...node, meta: { ...node.meta, videoDuration: 5 } },
    )

    expect(result.durationSeconds).toBe(3.0625)
  })

  it('does not freeze a previous video metadata duration into a newly generated result', () => {
    const node = generatedVideoNode()
    const result = normalizeCatalogTaskResult(
      {
        id: 't-video',
        kind: 'text_to_video',
        status: 'succeeded',
        assets: [{ type: 'video', url: 'oxlyc-local://asset/p/new-video.mp4' }],
        raw: {},
      },
      { ...node, meta: { ...node.meta, videoDuration: 8 } },
    )

    expect(result.durationSeconds).toBeUndefined()
  })
})

describe('GPT Image 2 档案（图像，2 模式打不同 taskKind 桶 + input_urls）', () => {
  const gptNode = (modeId: string, extra: Record<string, unknown> = {}): GenerationCanvasNode => ({
    id: 'g1', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '画只猫',
    meta: { modelKey: 'gpt-image-2-image-to-image', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'gpt-image-2', modeId }, ...extra },
  })
  it('文生图模式：taskKind=text_to_image，model=t2i enum，无 input_urls', () => {
    const built = buildCatalogTaskRequest(gptNode('t2i'))
    expect(built.request.kind).toBe('text_to_image')
    const ai = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.model).toBe('gpt-image-2-text-to-image')
    expect(ai).not.toHaveProperty('input_urls')
  })
  it('图生图模式：taskKind=image_edit，model=i2i enum，输入图进 input_urls（不是 reference_image_urls）', () => {
    const built = buildCatalogTaskRequest(gptNode('i2i', { referenceImageUrls: ['https://x/a.png', 'https://x/b.png'] }))
    expect(built.request.kind).toBe('image_edit')
    const ai = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.model).toBe('gpt-image-2-image-to-image')
    expect(ai.input_urls).toEqual(['https://x/a.png', 'https://x/b.png'])
    expect(ai).not.toHaveProperty('reference_image_urls')
  })
})

describe('Seedream 档案（图像，改图输入图走 image_urls，与 GPT 同桶不同键）', () => {
  const sdNode = (modeId: string, extra: Record<string, unknown> = {}): GenerationCanvasNode => ({
    id: 's1', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '改图',
    meta: { modelKey: 'seedream', modelVendor: 'kie', vendor: 'kie', archetype: { id: 'seedream', modeId }, ...extra },
  })
  it('文生图：taskKind=text_to_image，model=4.5 t2i enum', () => {
    const built = buildCatalogTaskRequest(sdNode('t2i'))
    expect(built.request.kind).toBe('text_to_image')
    expect((built.request.extras?.archetypeInput as Record<string, unknown>).model).toBe('seedream/4.5-text-to-image')
  })
  it('改图：taskKind=image_edit，输入图进 image_urls（不是 input_urls / reference_image_urls）', () => {
    const built = buildCatalogTaskRequest(sdNode('edit', { referenceImageUrls: ['https://x/1.png', 'https://x/2.png'] }))
    expect(built.request.kind).toBe('image_edit')
    const ai = built.request.extras?.archetypeInput as Record<string, unknown>
    expect(ai.model).toBe('seedream/4.5-edit')
    expect(ai.image_urls).toEqual(['https://x/1.png', 'https://x/2.png'])
    expect(ai).not.toHaveProperty('input_urls')
    expect(ai).not.toHaveProperty('reference_image_urls')
  })
})

describe('供应商真实 modelKey + 节点 meta.archetype.id：连线参考必须进入图生图字段', () => {
  const SOURCE_URL = 'https://x/direct-source.png'
  const source: GenerationCanvasNode = {
    id: 'source', kind: 'image', title: '源图', position: { x: 0, y: 0 }, prompt: '',
    result: { id: 'source-result', type: 'image', url: SOURCE_URL, createdAt: 0 },
  }

  it.each([
    ['apimart', 'doubao-seedream-4.5', 'seedream', 'edit', 'image_urls'],
    ['apimart', 'gemini-2.5-flash-image-preview', 'nano-banana', 'edit', 'image_urls'],
    ['modelscope', 'Qwen/Qwen-Image-Edit-2511', 'modelscope-image-edit', 'edit', 'image_url'],
    ['volcengine', 'doubao-seedream-5-0-260128', 'volcengine-seedream', 'edit', 'image_urls'],
    ['volcengine', 'doubao-seedream-4-5-251128', 'volcengine-seedream', 'edit', 'image_urls'],
    ['volcengine', 'doubao-seedream-4-0-250828', 'volcengine-seedream', 'edit', 'image_urls'],
  ])('%s / %s（%s.%s）：直接参考边进入 %s', (vendor, modelKey, archetypeId, modeId, inputKey) => {
    const target: GenerationCanvasNode = {
      id: 'target', kind: 'image', title: '目标图', position: { x: 100, y: 0 }, prompt: '改成蓝色',
      meta: {
        modelKey, modelAlias: modelKey, modelVendor: vendor, vendor,
        archetype: { id: archetypeId, modeId },
      },
    }
    const references = resolveGenerationReferences(target, {
      nodes: [source, target],
      edges: [{ id: 'source-target', source: source.id, target: target.id, mode: 'reference', order: 0 }],
    })
    const request = buildCatalogTaskRequest(target, { references }).request
    expect(request.kind).toBe('image_edit')
    expect((request.extras?.archetypeInput as Record<string, unknown>)[inputKey]).toEqual([SOURCE_URL])
  })
})

// ───────── 「接入即验证」零额度结构闸门 ─────────
// 遍历**每个内置档案 × 每个模式**：把该模式声明的参考槽都填上 → 构建请求 → 断言每个填进去的参考值
// 都真的到达了请求（extras.archetypeInput）。这正是 omni 参考图丢失那类 bug 的结构防线：以后任何模型/
// 模式若"声明了槽但参考没进请求"，这条直接红。动态遍历 MODEL_ARCHETYPES → 新增档案自动纳入，漏不掉。
describe('接入即验证（零额度）：每个档案/模式声明的参考槽，值都进得了请求', () => {
  // 槽 kind → 渲染层存它的 meta 键 + 一个 dummy 值（数组槽给数组）。
  const SLOT_FILL: Record<string, { key: string; value: unknown; flat: string[] }> = {
    first_frame: { key: 'firstFrameUrl', value: 'https://x/ff.png', flat: ['https://x/ff.png'] },
    last_frame: { key: 'lastFrameUrl', value: 'https://x/lf.png', flat: ['https://x/lf.png'] },
    image_ref: { key: 'referenceImageUrls', value: ['https://x/ir.png'], flat: ['https://x/ir.png'] },
    video_ref: { key: 'referenceVideoUrls', value: ['https://x/vr.mp4'], flat: ['https://x/vr.mp4'] },
    audio_ref: { key: 'referenceAudioUrls', value: ['https://x/ar.mp3'], flat: ['https://x/ar.mp3'] },
    source_video: { key: 'sourceVideoUrl', value: 'https://x/sv.mp4', flat: ['https://x/sv.mp4'] },
  }
  // 扁平出所有 url 字符串：含 combineSlotsInto 的 [{url,role}]，也含火山 content item 的
  // {image_url:{url}} / {video_url:{url}} / {audio_url:{url}}。只关心"槽值是否进入请求"，不关心供应商外壳。
  const flattenValues = (value: unknown): string[] => {
    if (typeof value === 'string') return /^https?:\/\//i.test(value) ? [value] : []
    if (Array.isArray(value)) return value.flatMap(flattenValues)
    if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).flatMap(flattenValues)
    return []
  }

  for (const archetype of MODEL_ARCHETYPES) {
    for (const mode of archetype.modes) {
      const refSlots = mode.slots.filter((s) => SLOT_FILL[s.kind])
      it(`${archetype.id} / ${mode.id}：${refSlots.length} 个参考槽的值都进请求（不静默丢）`, () => {
        const meta: Record<string, unknown> = {
          modelKey: archetype.identifierPatterns[0],
          modelVendor: 'kie', vendor: 'kie',
          archetype: { id: archetype.id, modeId: mode.id },
        }
        for (const s of refSlots) meta[SLOT_FILL[s.kind].key] = SLOT_FILL[s.kind].value
        const nodeKind = archetype.kind === 'image' ? 'image' : 'video'
        const node: GenerationCanvasNode = { id: 'g1', kind: nodeKind, title: '', position: { x: 0, y: 0 }, prompt: 'p', meta }
        const ai = buildCatalogTaskRequest(node).request.extras?.archetypeInput as Record<string, unknown>
        expect(ai, '档案模型必须产出 archetypeInput').toBeTruthy()
        const present = new Set(flattenValues(ai))
        for (const s of refSlots) {
          for (const v of SLOT_FILL[s.kind].flat) {
            expect(present.has(v), `${archetype.id}/${mode.id} 的槽 ${s.kind} 值未进请求体（会像 omni 参考图那样静默丢）`).toBe(true)
          }
        }
      })
    }
  }
})

describe('normalizeCatalogTaskResult — 终态失败抛出的是上游真原因（2026-07-30 用户真机回归）', () => {
  function failed(extra: Partial<TaskResultDto>): TaskResultDto {
    return {
      id: 'task_01KYRKKK35KCAASMFC7ND2PR6P',
      kind: 'text_to_image',
      status: 'failed',
      assets: [],
      raw: {},
      ...extra,
    }
  }

  it('用主进程给的一等字段 error，而不是「模型任务执行失败」', () => {
    expect(() => normalizeCatalogTaskResult(failed({ error: '测试图片任务失败' }), imageNode())).toThrow(CatalogTaskFailure)
    expect(() => normalizeCatalogTaskResult(failed({ error: 'Requested entity was not found.' }), imageNode())).toThrow(
      /Requested entity was not found\./,
    )
  })

  it.each(['task_query_failed', 'task_tracking_lost', 'task_unknown'])('keeps %s distinct from a confirmed provider rejection', code => {
    const action = () => normalizeCatalogTaskResult(failed({ raw: { code }, error: '查询未完成' }), imageNode())
    expect(action).toThrow(/查询未完成/)
    expect(action).not.toThrow(CatalogTaskFailure)
  })

  it('taskId / kind 仍带在后缀里（支持排查用）', () => {
    expect(() => normalizeCatalogTaskResult(failed({ error: 'boom' }), imageNode())).toThrow(
      /taskId=task_01KYRKKK35KCAASMFC7ND2PR6P, kind=text_to_image/,
    )
  })

  it('主进程也扒不出原因时才落兜底文案（不编造）', () => {
    expect(() =>
      normalizeCatalogTaskResult(failed({ raw: { data: { status: 'failed' } } }), imageNode()),
    ).toThrow(/模型任务执行失败/)
  })
})

// 群反馈 2026-07-30：Codex 生图「接入正常、到拉取步骤超时」——根因是本地生图(codex `codex exec $imagegen`,
// 官方 smoke 就 ~75s)被按快道云 API 的 2min 硬超时腰斩。修法：按「后端时延」分档,本地进程后端进慢道。
describe('resolvePollBudget / isSlowLaneBackend — 轮询超时按后端时延分档（本地生图不被云 API 的 2min 腰斩）', () => {
  it('本地进程后端(codex-local/comfyui-local)的图像任务走慢道（5min 后提示仍在生成），不是 2min', () => {
    for (const vendor of ['codex-local', 'comfyui-local']) {
      for (const kind of ['text_to_image', 'image_edit'] as const) {
        expect(isSlowLaneBackend(kind, vendor)).toBe(true)
        expect(resolvePollBudget(kind, vendor)).toEqual({ softMs: 300000, hardMs: Infinity })
      }
    }
  })

  it('视频任务仍走慢道（与后端无关）', () => {
    expect(isSlowLaneBackend('text_to_video', 'apimart')).toBe(true)
    expect(resolvePollBudget('image_to_video', 'kie')).toEqual({ softMs: 300000, hardMs: 1200000 })
  })

  it('快道云图像 API（apimart/kie 等）2min 后提示仍在生成，继续查询', () => {
    expect(isSlowLaneBackend('text_to_image', 'apimart')).toBe(false)
    expect(resolvePollBudget('text_to_image', 'apimart')).toEqual({ softMs: 120000, hardMs: Infinity })
    expect(resolvePollBudget('image_edit', 'kie')).toEqual({ softMs: 120000, hardMs: Infinity })
  })
})

it('shows Doubao confirmation and delayed progress and offers original-task recovery on a paused lookup', async () => {
  const running: TaskResultDto = { id: 'media-test', kind: 'image_to_video', status: 'running', assets: [], raw: { doubaoProgress: 'accepted' } }
  const query = vi.fn()
  for (const state of ['confirmation', 'generating', 'checking', 'retrieving', 'paused']) {
    query.mockResolvedValueOnce({ result: { ...running, raw: { doubaoProgress: state, fail_reason: '请重新拉取' } } })
  }
  const messages: string[] = []
  await expect(waitForCatalogTaskResult('doubao-native-video', { kind: running.kind, prompt: 'test' }, running, {
    fetchTaskResult: query, pollIntervalMs: 1, onProgress: progress => messages.push(progress.message || ''),
  })).rejects.toMatchObject({ recoverable: true, reason: '请重新拉取', detail: { taskId: running.id } })
  expect(messages).toEqual([expect.stringContaining('豆包已受理'), expect.stringContaining('核对豆包的确认请求'),
    expect.stringContaining('正在生成'), expect.stringContaining('重新查询'), expect.stringContaining('正在获取文件')])
  expect(query).toHaveBeenCalledTimes(5)
  expect(query.mock.calls.every(([payload]) => payload.taskId === running.id && !payload.resumeDoubao)).toBe(true)
})

it('continues querying the same image after thirty minutes of processing', async () => {
  vi.useFakeTimers()
  try {
    const running: TaskResultDto = { id: 'accepted', kind: 'text_to_image', status: 'running', assets: [], raw: null }
    const done: TaskResultDto = { ...running, status: 'succeeded', assets: [{ type: 'image', url: 'https://example.com/output.png' }] }
    const query = vi.fn().mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 30 * 60_000)
      return { result: running }
    }).mockResolvedValueOnce({ result: done })
    const progress = vi.fn()
    const result = waitForCatalogTaskResult('apimart', { kind: 'text_to_image', prompt: 'test' }, running,
      { fetchTaskResult: query, pollIntervalMs: 1800000, pollRandom: () => 0.5, onProgress: progress })
    await vi.runAllTimersAsync()
    expect(await result).toEqual(done)
    expect(query).toHaveBeenCalledTimes(2)
    expect(query.mock.calls.every(([payload]) => payload.taskId === 'accepted')).toBe(true)
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'still-generating' }))
  } finally {
    vi.useRealTimers()
  }
})
