export type NativeMediaProvider = 'qoder' | 'workbuddy' | 'codex' | 'antigravity'
export type NativeMediaKind = 'image' | 'video'
export type NativeMediaMode = 'text_to_image' | 'image_edit' | 'text_to_video' | 'image_to_video'
/** Canvas keys are namespaced so API-specific size/quality conversions cannot rewrite them. */
export type NativeMediaParameter = {
  key: string; nativeKey: string; label: string; type: 'select' | 'number' | 'text' | 'boolean';
  options: Array<{ value: string | number | boolean; label: string }>;
  defaultValue?: string | number | boolean; min?: number; max?: number; step?: number; placeholder?: string;
}
export type NativeMediaParameters = Partial<Record<NativeMediaMode, NativeMediaParameter[]>>
export type NativeMediaModel = { id: string; name: string; modes: NativeMediaMode[];
  parameters?: NativeMediaParameters; parameterNotice?: string; parameterSource?: string;
  resolvedModels?: Partial<Record<NativeMediaMode, string>>; maxReferences?: number }
export type NativeMediaCapability = {
  kind: NativeMediaKind; vendorKey: string; supported: boolean; available: boolean; enabled: boolean
  reason: string; models: NativeMediaModel[]
}
export type NativeMediaStatus = {
  provider: NativeMediaProvider; version: string; capabilities: NativeMediaCapability[]
}
export type NativeMediaBridge = {
  status: (provider: NativeMediaProvider, force?: boolean) => Promise<NativeMediaStatus>
  setEnabled: (provider: NativeMediaProvider, kind: NativeMediaKind, enabled: boolean) => Promise<NativeMediaStatus>
}
export const nativeMediaVendorKey = (provider: NativeMediaProvider, kind: NativeMediaKind): string =>
  provider === 'codex' && kind === 'image' ? 'codex-local' : `${provider}-native-${kind}`
export function isNativeMediaVendor(key: unknown): boolean {
  return typeof key === 'string' && (key === 'codex-local' || /^(qoder|workbuddy|antigravity)-native-(image|video)$/.test(key))
}
