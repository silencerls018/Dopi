export type NativeMediaProvider = 'qoder' | 'workbuddy' | 'codex' | 'antigravity' | 'doubao'
export type NativeMediaKind = 'image' | 'video'
export type NativeMediaMode = 'text_to_image' | 'image_edit' | 'text_to_video' | 'image_to_video'
/** Canvas keys are namespaced so API-specific size/quality conversions cannot rewrite them. */
export type NativeMediaParameter = {
  key: string; nativeKey: string; label: string; type: 'select' | 'number' | 'text' | 'boolean';
  options: Array<{ value: string | number | boolean; label: string }>;
  defaultValue?: string | number | boolean; min?: number; max?: number; step?: number; placeholder?: string; description?: string;
}
export type NativeMediaParameters = Partial<Record<NativeMediaMode, NativeMediaParameter[]>>
export type DoubaoMediaProgress = 'accepted' | 'generating' | 'confirmation' | 'attention' | 'checking' | 'retrieving' | 'paused'
/** Limits reported by the signed-in account. Media totals count video and audio together. */
export type NativeReferenceLimits = {
  maxReferences?: number; maxVideoReferences?: number; maxAudioReferences?: number
  maxVideoSeconds?: number; maxAudioSeconds?: number; maxMediaSeconds?: number; maxMediaReferences?: number
}
export type NativeMediaModel = { id: string; name: string; modes: NativeMediaMode[];
  parameters?: NativeMediaParameters; parameterNotice?: string; parameterSource?: string;
  resolvedModels?: Partial<Record<NativeMediaMode, string>> } & NativeReferenceLimits
export type NativeMediaCapability = {
  kind: NativeMediaKind; vendorKey: string; supported: boolean; available: boolean; enabled: boolean
  reason: string; models: NativeMediaModel[]; lockedModels?: string[]
}
export type NativeMediaStatus = {
  provider: NativeMediaProvider; version: string; capabilities: NativeMediaCapability[]
  catalogChanged?: boolean; menuUnavailable?: boolean
}
export type DoubaoVideoTarget = { taskId: string; projectId: string; nodeId: string }
export type DoubaoVideoReview = { taskId: string; token: string; text: string }
export type NativeMediaBridge = {
  reviewDoubaoVideo?: (target: DoubaoVideoTarget) => Promise<DoubaoVideoReview>
  confirmDoubaoVideo?: (input: DoubaoVideoTarget & { token: string; grantId: string }) => Promise<void>
  status: (provider: NativeMediaProvider, force?: boolean) => Promise<NativeMediaStatus>
  setEnabled: (provider: NativeMediaProvider, kind: NativeMediaKind, enabled: boolean) => Promise<NativeMediaStatus>
  doubaoProjectChat?: (enabled?: boolean) => Promise<boolean>
}
export const nativeMediaVendorKey = (provider: NativeMediaProvider, kind: NativeMediaKind): string =>
  provider === 'codex' && kind === 'image' ? 'codex-local' : `${provider}-native-${kind}`
export function isDoubaoMediaVendor(key: unknown): boolean {
  return key === 'doubao-native-image' || key === 'doubao-native-video'
}
export function isNativeMediaVendor(key: unknown): boolean {
  return typeof key === 'string' && (key === 'codex-local' || isDoubaoMediaVendor(key) || /^(qoder|workbuddy|antigravity)-native-(image|video)$/.test(key))
}
