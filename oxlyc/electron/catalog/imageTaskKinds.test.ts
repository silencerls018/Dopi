import { expect,it } from 'vitest'
import { imageTaskKindsForModel, type ImageTaskKind } from './imageTaskKinds'
import { parseUpdreamModels, updreamModelKey } from './updreamSchema'
import { UPDREAM_MAPPINGS } from './updreamCatalog'
import { LIBTV_CURATED_MAPPINGS } from './libtv'
import { mediaCliMappings } from './mediaCliCatalog'
import { mediaCliModelKey } from './mediaCliContract'
import { nadouModel } from './mediaCliSchema'
import { shotCliImageParams } from './shotCliImageParams'
import { SIXHOME_IMAGE_MAPPINGS } from './sixhomeVendor'
import type { Mapping,Model } from './types'

const model = (modelKey:string,vendorKey='studio'):Model=>({vendorKey,modelKey,kind:'image',labelZh:modelKey,enabled:true,createdAt:'',updatedAt:''})
const route = (kind:ImageTaskKind,body:unknown,modelKey?:string):Mapping=>({id:kind,vendorKey:'studio',taskKind:kind,modelKey,
  enabled:true,name:kind,createdAt:'',updatedAt:'',create:{method:'POST',path:'/images',body:body as Mapping['create']['body']}})
const prompt={prompt:'{{request.prompt}}'}, edit={...prompt,image:'{{request.params.image_url}}'}

function vendorRoutes(vendorKey: string, rows: Pick<Mapping, 'id' | 'name' | 'taskKind' | 'create'>[]): Mapping[] {
  return rows.map(row => ({ ...row, vendorKey, enabled: true, createdAt: '', updatedAt: '' }))
}

it('projects the synced Updream reference slot and preserves an unrelated HTTP vendor with the same key', () => {
  const [spec] = parseUpdreamModels('image', { models: [{ value: 'gpt-image-2', max_reference_images: 1 }] })
  const synced = { ...model(updreamModelKey(spec), 'updream'), meta: { updreamModel: spec } }
  expect(imageTaskKindsForModel(synced, vendorRoutes('updream', UPDREAM_MAPPINGS))).toEqual(['text_to_image', 'image_edit'])
  expect(shotCliImageParams(synced, ['base.png'])).toMatchObject({ updream_mode: 'reference', updream_image_ref: ['base.png'] })
  expect(() => shotCliImageParams(synced, ['a.png', 'b.png'])).toThrow()
  const saved = model('private-studio', 'updream')
  const http = route('text_to_image', { ...prompt, model: '{{model.model_key}}' }, saved.modelKey)
  expect(imageTaskKindsForModel(saved, [{ ...http, vendorKey: saved.vendorKey }])).toEqual(['text_to_image'])
})

it('offers LibTV seed and synced model modes through its shared create route', () => {
  const routes = vendorRoutes('libtv-live', LIBTV_CURATED_MAPPINGS)
  const image = model('lib-image-2.5-s', 'libtv-live')
  const editOnly = model('qwen-edit', 'libtv-live')
  expect(imageTaskKindsForModel(image, routes)).toEqual(['text_to_image', 'image_edit'])
  expect(imageTaskKindsForModel(editOnly, routes)).toEqual(['image_edit'])
  expect(imageTaskKindsForModel(model('mj-v8.2', 'libtv-live'), routes)).toEqual([])
  expect(shotCliImageParams(editOnly, ['base.png'])).toMatchObject({modeType:'image2image',libtv_images:['base.png']})
  expect(imageTaskKindsForModel(model('gpt-image-2', 'libtv-live'), routes)).toEqual([])

  const synced = model('new-image', 'libtv-live')
  const meta = { libtvSchema: { modelKey: synced.modelKey, modality: 'image', properties: {},
    config: { generateTypes: { text: true } } } }
  expect(imageTaskKindsForModel({ ...synced, meta }, routes)).toEqual(['text_to_image'])
  expect(shotCliImageParams({ ...synced, meta }, [])).toEqual({})
  expect(() => shotCliImageParams({ ...synced, meta }, ['base.png'])).toThrow('生图模式')
  expect(imageTaskKindsForModel(image, routes.filter(row => row.taskKind !== 'image_edit'))).toEqual(['text_to_image'])
  const queryRoutes = routes.map(row => ({ ...row, create: LIBTV_CURATED_MAPPINGS[0].query }))
  expect(imageTaskKindsForModel(image, queryRoutes)).toEqual([])
})

it('checks a shared media CLI route against its synced model and provider', () => {
  const synced = nadouModel({ name: 'studio' }, 'image_ref', 'Studio')!
  const image = { ...model(mediaCliModelKey(synced), 'nadou'), meta: { mediaCliModel: synced } }
  expect(imageTaskKindsForModel(image, vendorRoutes('nadou', mediaCliMappings('nadou')))).toEqual(['image_edit'])
  expect(shotCliImageParams(image, ['base.png'])).toMatchObject({media_cli_mode:'image_ref',media_cli_image_ref:['base.png']})
  expect(imageTaskKindsForModel(image, vendorRoutes('nadou', mediaCliMappings('xiaoyunque')))).toEqual([])
})

it('reports actual enabled channels of a known Sixhome model without borrowing another model route',()=>{
  const sun=model('gpt-image-2.5-sunburst','sixhome'),gemini=model('gemini-3.0','sixhome')
  expect(imageTaskKindsForModel(sun,SIXHOME_IMAGE_MAPPINGS)).toEqual(['text_to_image','image_edit'])
  expect(imageTaskKindsForModel(gemini,SIXHOME_IMAGE_MAPPINGS.map(m=>({...m,enabled:m.modelKey!==gemini.modelKey || m.taskKind!=='image_edit'})))).toEqual(['text_to_image'])
  expect(imageTaskKindsForModel(model('unrecognized','sixhome'),SIXHOME_IMAGE_MAPPINGS)).toEqual([])
})

it('verifies the actual model, image and prompt wires and rejects unknown generic or custom routes',()=>{
  const target=model('private-model')
  expect(imageTaskKindsForModel(target,[route('text_to_image',prompt,target.modelKey),route('image_edit',edit,target.modelKey)])).toEqual(['text_to_image','image_edit'])
  expect(imageTaskKindsForModel(target,[route('text_to_image',prompt,'other'),route('image_edit',prompt,target.modelKey)])).toEqual([])
  expect(imageTaskKindsForModel(target,[route('image_edit',{image:'{{request.params.image_url}}'},target.modelKey)])).toEqual([])
  expect(imageTaskKindsForModel(target,[route('text_to_image',prompt),route('image_edit',edit)])).toEqual([])
  expect(imageTaskKindsForModel({...target,meta:{imageOptions:{supportsReferenceImages:true}}},[route('image_edit',edit)])).toEqual(['image_edit'])
  expect(imageTaskKindsForModel({...target,meta:{imageOptions:{supportsReferenceImages:false}}},[route('image_edit',edit,target.modelKey)])).toEqual([])
  expect(imageTaskKindsForModel({...target,customCall:{script:'return 1',updatedAt:''}},[route('image_edit',edit,target.modelKey)])).toEqual([])
})

it('does not offer edit from an archive or an upscaler whose mode cannot take the move instruction',()=>{
  expect(imageTaskKindsForModel(model('imagen-4.0-apimart'),[route('image_edit',edit,'imagen-4.0-apimart')])).toEqual([])
  expect(imageTaskKindsForModel(model('dreamina-upscale'),[route('image_edit',edit,'dreamina-upscale')])).toEqual([])
})

it('requires an unknown model on a shared creation route to be selected on the wire', () => {
  const image = model('private-image')
  const generic = route('text_to_image', { ...prompt, model:'other-model' })
  expect(imageTaskKindsForModel(image, [generic])).toEqual([])
  const pathSelected = { ...generic, create:{ ...generic.create, path:'/models/{{model.model_key}}:generate', body:prompt } }
  expect(imageTaskKindsForModel(image, [pathSelected])).toEqual(['text_to_image'])
  expect(imageTaskKindsForModel({ ...image, meta:{ imageOptions:{ supportsTextToImage:false } } }, [pathSelected])).toEqual([])
})
