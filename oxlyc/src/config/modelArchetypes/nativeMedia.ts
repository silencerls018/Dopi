import type { ModelArchetype, ArchetypeMode } from './types';
import { isNativeMediaVendor, type NativeMediaModel } from '../../desktop/nativeMediaBridgeTypes';
import { CODEX_IMAGE_PROMPT_CONTROLS, CODEX_IMAGE_PROMPT_NOTICE } from '../../../electron/catalog/codexImagePreferences';

/** Native tool modes, not reasoning-model names, define the canvas inputs. */
export function nativeMediaArchetype(vendor: string, modelKey: string, meta: unknown): ModelArchetype | null {
  if (!isNativeMediaVendor(vendor)) return null;
  const data = (meta as { nativeMedia?: NativeMediaModel } | undefined)?.nativeMedia;
  if (!Array.isArray(data?.modes) || !data.modes.length) return null;
  const modes: ArchetypeMode[] = data.modes.map(mode => {
    const reference = mode === 'image_edit' || mode === 'image_to_video';
    return { id: vendor === 'codex-local' ? (reference ? 'i2i' : 't2i') : mode, intent: reference ? (mode === 'image_edit' ? 'edit' : 'single') : 'text',
      vendorTerm: { text_to_image: '文生图', image_edit: '改图', text_to_video: '文生视频', image_to_video: '图生视频' }[mode],
      hint: vendor === 'codex-local' ? CODEX_IMAGE_PROMPT_NOTICE : data.parameterNotice || '使用已登录客户端的原生生成能力，消耗对应账号额度。具体规格由原生模型决定。',
      promptRequired: true, transportTaskKind: mode,
      slots: reference ? [{ kind: 'image_ref' as const, label: '参考图片', min: 1, max: data.maxReferences || 1, inputKey: 'reference_images' }] : [],
      params: [...(data.parameters?.[mode] || []), ...(vendor === 'codex-local' ? CODEX_IMAGE_PROMPT_CONTROLS : [])],
    };
  });
  return { id: vendor === 'codex-local' ? 'codex-imagegen' : `${vendor}:${modelKey}`, family: vendor, label: modelKey, kind: vendor.endsWith('video') ? 'video' : 'image',
    defaultModeId: modes[0].id, transportTaskKind: modes[0].transportTaskKind!, modes, identifierPatterns: [modelKey] };
}
