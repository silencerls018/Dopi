import type { TaskRequestDto } from '../../api/taskApi'
import { isJsonRecord } from '../../../../electron/jsonUtils'
import { ASPECT_RATIO_KEYS } from '../../../../electron/shared/canvasMediaGeometry'
import { isImagePortraitRatio } from '../../../../electron/shared/imagePortraitRatios'
import { readCachedModelOptions } from '../../../config/modelCatalogCache'
import { isAspectControl, nodeSelectedModelAddress } from '../nodes/controls/parameterControlModel'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'

/** Quote and run use the same projection. Only the request copy may contain the extra instruction. */
export function projectImageRatio(request: TaskRequestDto, meta: Record<string, unknown>) {
  const extras = request.extras
  if (!extras) return
  const guide = extras.imageRatioGuide
  delete extras.imageRatioGuide
  if (request.kind !== 'text_to_image' && request.kind !== 'image_edit') return
  if (!isJsonRecord(guide) || !isImagePortraitRatio(guide.ratio)) return
  const { key, ratio, auto } = guide
  if (typeof key !== 'string' || extras[key] !== ratio || typeof auto !== 'string' || !/^(auto|adaptive)$/i.test(auto)) return

  // Re-check the active mode on restored nodes. A provider may have added a native preset or withdrawn Auto.
  const { modelKey, vendorKey } = nodeSelectedModelAddress(meta)
  const option = readCachedModelOptions('image')?.find(item =>
    item.vendor === vendorKey && (item.modelKey || item.value) === modelKey)
  const controls = resolveRenderedControls(option ?? { modelKey, value: modelKey, label: modelKey, vendor: vendorKey, meta }, meta, true, false)
  const control = controls.find(item => item.key === key && isAspectControl(item))
  if (control) {
    const choice = control.options.find(item => (typeof item === 'string' ? item : item.value) === ratio)
    if (!choice) throw new Error(`当前模型不再支持 ${ratio}，请重新选择图片比例。`)
    if (typeof choice === 'string' || !('automaticRatio' in choice)) return
    if (choice.automaticRatio !== auto) throw new Error('自动尺寸选项已变化，请重新选择图片比例。')
  } else if (option || controls.length || !ASPECT_RATIO_KEYS.some(alias => alias === key)) {
    throw new Error('当前生图模式的比例选项已变化，请重新选择图片比例。')
  }

  const wire = { ...extras }
  // Catalog bindings can mirror one choice into several aliases. Keep unrelated size tiers (e.g. size=2K).
  for (const alias of [key, ...ASPECT_RATIO_KEYS]) if (wire[alias] === ratio) wire[alias] = auto
  if (isJsonRecord(wire.archetypeInput) && wire.archetypeInput[key] === ratio)
    wire.archetypeInput = { ...wire.archetypeInput, [key]: auto }
  const example = ratio === '6:11' && !controls.some(item => item.key === 'resolution')
    ? '（例如宽 768 像素、高 1408 像素）' : ''
  request.prompt = `${request.prompt ?? ''}\n\n请直接输出宽高比严格为 ${ratio} 的竖图${example}，以图片本身的像素宽高为准，不要靠补边实现比例。`
  request.extras = wire
}
