/** Legacy catalog identities. Their optional compatibility mode is separate from native canvas/media. */
export const LEGACY_NATIVE_TEXT_VENDORS = ['qoder-agent', 'workbuddy-agent', 'codex-agent', 'antigravity-agent', 'doubao-agent'] as const;

export function isLegacyNativeTextVendor(value: unknown): boolean {
  return typeof value === 'string' && (LEGACY_NATIVE_TEXT_VENDORS as readonly string[]).includes(value);
}

export function nativeTextCompatibilityMessage(_vendor?: string): string {
  return '本机账号文本兼容模式当前已关闭。可在模型与服务中开启兼容模式，或为 Hermes 改选正式文本 API；画布本机智能体仍可直接使用。原账号、模型设置和凭据已保留。';
}

export class NativeTextCompatibilityDisabledError extends Error {
  constructor(vendor?: string) {
    super(nativeTextCompatibilityMessage(vendor));
    this.name = 'NativeTextCompatibilityDisabledError';
  }
}

export function assertTextVendorCompatibility(vendor: unknown, compatibilityEnabled = false): void {
  if (!compatibilityEnabled && isLegacyNativeTextVendor(vendor)) throw new NativeTextCompatibilityDisabledError(String(vendor));
}
