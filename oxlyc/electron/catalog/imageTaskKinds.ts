import { isNativeMediaVendor } from '../ai/nativeMedia/contract'
import { renderTemplateValue } from '../ai/requestPipeline'
import { isJsonRecord } from '../jsonUtils'
import { archetypeIdForModel } from './archetypeIdentity'
import { ARCHETYPE_IMAGE_TASK_KINDS } from './archetypeImageTaskKinds.generated'
import { isCreativeProvider } from './creativeMediaContract'
import { isMediaCliProvider } from './mediaCliContract'
import { templateContext } from './profileHttpRequest'
import { promptedImageKinds, type ImageTaskKind } from './promptedImageKinds'
import { resolveSyncedRunningHubArchetype } from './runninghubSchema'
import { selectRunningHubTaskMapping } from './runninghubTaskMapping'
import { hasSharedCliImageRoute, seededLibtvImageKinds, syncedCliImageProfile } from './shotCliImageParams'
import { syncedSixhomeModel } from './sixhomeModels'
import { SIXHOME_IMAGE_ARCHETYPE_ID, SIXHOME_IMAGE_MODELS } from './sixhomeImageContract'
import { imageEditGuardError } from './taskParams'
import { selectTaskMapping, type Mapping, type Model } from './types'

export type { ImageTaskKind } from './promptedImageKinds'
const probePrompt = 'DOPI_IMAGE_CAPABILITY_PROMPT'
const probeImage = 'https://example.invalid/dopi-image-capability.png'
const probeModel = 'DOPI_IMAGE_CAPABILITY_MODEL'

function declaredKinds({vendorKey,modelKey,modelAlias}:Model,meta:Record<string,unknown>): ImageTaskKind[] | undefined {
  if (vendorKey === 'sixhome') return (syncedSixhomeModel(modelKey, meta)?.kind === 'image' || SIXHOME_IMAGE_MODELS.some(m => m.modelKey === modelKey))
    ? ARCHETYPE_IMAGE_TASK_KINDS[SIXHOME_IMAGE_ARCHETYPE_ID] : []
  if (isNativeMediaVendor(vendorKey) && isJsonRecord(meta.nativeMedia) && Array.isArray(meta.nativeMedia.modes)) {
    const modes = meta.nativeMedia.modes
    return (['text_to_image','image_edit'] as const).filter(kind => modes.includes(kind))
  }
  if (hasSharedCliImageRoute(vendorKey, modelKey) && (vendorKey !== 'tapnow' || meta.tapnowModel) && (vendorKey !== 'updream' || meta.updreamModel)) {
    const synced = syncedCliImageProfile(vendorKey, modelKey, meta)
    return synced ? promptedImageKinds(synced) : vendorKey === 'libtv-live' ? seededLibtvImageKinds(modelKey, meta) : []
  }
  if (vendorKey === 'runninghub') {
    const synced = resolveSyncedRunningHubArchetype(modelKey, meta)
    if (synced) return promptedImageKinds(synced)
  }
  const explicit = typeof meta.archetypeId === 'string' ? meta.archetypeId :
    isJsonRecord(meta.archetype) && typeof meta.archetype.id === 'string' ? meta.archetype.id : undefined
  const id = explicit || archetypeIdForModel(modelKey,modelAlias)
  return id && Object.hasOwn(ARCHETYPE_IMAGE_TASK_KINDS,id) ? ARCHETYPE_IMAGE_TASK_KINDS[id] : undefined
}

function processCanCreateImage(mapping: Mapping, model: Model, kind: ImageTaskKind): boolean {
  const { method, process } = mapping.create
  if (method !== 'PROCESS' || !process || !Array.isArray(process.args)) return false
  const [command, provider, mediaKind] = process.args
  switch (process.parser) {
    case 'libtv-cli':
      return model.vendorKey === 'libtv-live' && !command
    case 'updream-cli':
      return model.vendorKey === 'updream' && command === 'create'
    case 'oiioii-cli':
      return model.vendorKey === 'oiioii' && command === 'create'
    case 'tapnow-mcp':
      return model.vendorKey === 'tapnow' && command === 'create'
    case 'media-cli':
      return isMediaCliProvider(provider) && provider === model.vendorKey && command === 'create'
    case 'creative-media':
      return isCreativeProvider(provider) && provider === model.vendorKey && command === 'create'
    case 'native-media':
      return isNativeMediaVendor(model.vendorKey) && model.vendorKey === `${provider}-native-image` &&
        mediaKind === 'image' && command === 'create'
    case 'sixhome-image':
      return model.vendorKey === 'sixhome' && mapping.modelKey === model.modelKey && command === 'create'
    case 'codex-cli-image':
      return model.vendorKey === 'codex-local' && mapping.modelKey === model.modelKey && !command
    case 'dreamina-cli':
      return model.vendorKey === 'dreamina' && mapping.modelKey === model.modelKey &&
        command === (kind === 'image_edit' ? 'image2image' : 'text2image')
    default:
      return false
  }
}

/** Inspect the configured request without reading media, contacting the vendor or running custom code. */
export function imageTaskKindsForModel(model:Model,mappings:Mapping[]):ImageTaskKind[] {
  if (!model.enabled || model.kind !== 'image' || model.customCall?.script?.trim()) return []
  const meta = isJsonRecord(model.meta) ? model.meta : {}
  const imageOptions = [meta.imageOptions, meta.imageConfig, meta.image].find(isJsonRecord) ?? meta
  const declared = declaredKinds(model,meta)
  const kinds:ImageTaskKind[] = []
  for (const kind of ['text_to_image','image_edit'] as const) {
    const edit = kind === 'image_edit'
    if (!edit && imageOptions.supportsTextToImage === false) continue
    if (edit && (imageOptions.supportsReferenceImages === false || imageOptions.supportsImageToImage === false)) continue
    const mapping = model.vendorKey==='runninghub' ? selectRunningHubTaskMapping(mappings,model,kind,model.modelKey)
      : selectTaskMapping(mappings,model.vendorKey,kind,model.modelKey)
    if (!mapping?.create?.path) continue
    const mode = declared?.includes(kind)
    if (declared && !mode) continue
    const sharedUndeclared = !mapping.modelKey && !mode
    if (sharedUndeclared && edit && imageOptions.supportsReferenceImages!==true) continue
    const operation=mapping.create
    if (operation.process) {
      // Shared CLI routes dispatch the selected model at runtime. Require its declared
      // mode and the adapter's create command, just as for model-specific routes.
      if (!mode || !processCanCreateImage(mapping, model, kind)) continue
    } else {
      if (operation.method==='PROCESS' || operation.method==='GET') continue
      // Onboarding writes a vendor-wide text-to-image route. An unprofiled image
      // can use it when the selected model is actually transmitted by that route.
      const needsModelTarget = sharedUndeclared && !edit
      const target = needsModelTarget ? {...model, modelKey:probeModel, modelAlias:probeModel} : model
      const request = {kind,prompt:probePrompt,extras:{modelKey:target.modelKey,modelAlias:target.modelKey,
        ...(edit && {referenceImages:[probeImage]})}}
      const wire = operation.multipart ?? operation.body
      if (!wire || imageEditGuardError(kind,request,true,model.modelKey,operation.body)) continue
      const context = templateContext(request,target,'',{},operation.paramMap)
      const rendered = JSON.stringify(renderTemplateValue(wire,context))
      if (!rendered?.includes(probePrompt) || (edit && !rendered.includes(probeImage))) continue
      if (needsModelTarget && !rendered.includes(probeModel)) {
        const routing = renderTemplateValue([operation.path,operation.query,operation.headers],context)
        if (!JSON.stringify(routing).includes(probeModel)) continue
      }
    }
    kinds.push(kind)
  }
  return kinds
}
