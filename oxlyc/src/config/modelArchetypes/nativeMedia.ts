import type { ModelArchetype, ArchetypeMode, ArchetypeReferenceSlot } from './types';
import { isDoubaoMediaVendor, isNativeMediaVendor, type NativeMediaModel, type NativeMediaParameter, type NativeReferenceLimits } from '../../desktop/nativeMediaBridgeTypes';
import { doubaoMediaPreview, doubaoVideoLimits } from '../../../electron/ai/nativeMedia/doubaoModels';
import { CODEX_IMAGE_PROMPT_CONTROLS, CODEX_IMAGE_PROMPT_NOTICE } from '../../../electron/catalog/codexImagePreferences';

function videoSlots(data: NativeReferenceLimits): ArchetypeReferenceSlot[] {
  const slots: ArchetypeReferenceSlot[] = [];
  if (data.maxReferences) slots.push({ kind: 'image_ref', label: '参考图片', inputKey: 'reference_images', min: 0, max: data.maxReferences });
  if (data.maxVideoReferences) slots.push({ kind: 'video_ref', label: '参考视频', inputKey: 'reference_video_urls', min: 0, max: data.maxVideoReferences });
  if (data.maxAudioReferences) slots.push({ kind: 'audio_ref', label: '参考音频', inputKey: 'reference_audio_urls', min: 0, max: data.maxAudioReferences });
  if (slots.length === 1) slots[0].min = 1;
  return slots;
}

// Use the standard seconds slider only for a continuous native menu. Keep the
// original select schema in the main process so every submitted value is checked.
function canvasParameter(control: NativeMediaParameter): NativeMediaParameter {
  if (control.nativeKey !== 'duration' || control.type !== 'select' || control.options.length < 2) return control;
  const min = control.options[0].value;
  if (typeof min !== 'number' || !Number.isInteger(min) || min < 1 ||
    !control.options.every((o, i) => o.value === min + i && o.label === o.value + 's')) return control;
  return { ...control, type: 'number', min, max: min + control.options.length - 1, step: 1 };
}

/** Native tool modes, not reasoning-model names, define the canvas inputs. */
export function nativeMediaArchetype(vendor: string, modelKey: string, meta: unknown): ModelArchetype | null {
  if (!isNativeMediaVendor(vendor)) return null;
  let data = (meta as { nativeMedia?: NativeMediaModel } | undefined)?.nativeMedia;
  if (isDoubaoMediaVendor(vendor) && modelKey.startsWith(vendor + '/')) {
    // Older projects stored a text-only snapshot with maxReferences: 0.
    // A new text-only video profile omits that field. Respect the live menu.
    const id = modelKey.slice(vendor.length + 1);
    const video = vendor === 'doubao-native-video';
    if (data?.id !== id) data = doubaoMediaPreview(video ? 'video' : 'image', id);
    else if (data.maxReferences === 0 && (video || id === 'seedream-5.5') &&
      !data.modes?.includes(video ? 'image_to_video' : 'image_edit'))
      data = doubaoMediaPreview(video ? 'video' : 'image', id) ?? data;
  }
  if (!Array.isArray(data?.modes) || !data.modes.length) return null;
  const modes: ArchetypeMode[] = data.modes.map(mode => {
    const reference = mode === 'image_edit' || mode === 'image_to_video';
    const videoReference = vendor === 'doubao-native-video' && mode === 'image_to_video' ? doubaoVideoLimits(data) : undefined;
    return { id: vendor === 'codex-local' ? (reference ? 'i2i' : 't2i') : mode, intent: videoReference ? 'character' : reference ? (mode === 'image_edit' ? 'edit' : 'single') : 'text',
      vendorTerm: { text_to_image: '文生图', image_edit: isDoubaoMediaVendor(vendor) ? '图生图' : '改图', text_to_video: '文生视频', image_to_video: '图生视频' }[mode],
      hint: vendor === 'codex-local' ? CODEX_IMAGE_PROMPT_NOTICE : data.parameterNotice || '使用已登录客户端的原生生成能力，消耗对应账号额度。具体规格由原生模型决定。',
      promptRequired: true, transportTaskKind: mode,
      maxMediaReferences: videoReference?.maxMediaReferences,
      slots: videoReference ? videoSlots(videoReference) : reference
        ? [{ kind: 'image_ref' as const, label: '参考图片', min: 1, max: data.maxReferences || 1, inputKey: 'reference_images' }] : [],
      params: [...(data.parameters?.[mode] || []).map(canvasParameter), ...(vendor === 'codex-local' ? CODEX_IMAGE_PROMPT_CONTROLS : [])],
    };
  });
  const automaticReferenceModeId = isDoubaoMediaVendor(vendor) ? modes.find(mode => mode.slots.length)?.id : undefined;
  return { id: vendor === 'codex-local' ? 'codex-imagegen' : `${vendor}:${modelKey}`, family: vendor, label: modelKey, kind: vendor.endsWith('video') ? 'video' : 'image',
    automaticReferenceModeId,
    defaultModeId: modes[0].id, transportTaskKind: modes[0].transportTaskKind!, modes, identifierPatterns: [modelKey] };
}
