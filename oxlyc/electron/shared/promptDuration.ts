/** Requested clip length is a preference; authored action owns the actual duration. */
export const DEFAULT_PROMPT_TARGET_DURATION_SECONDS = 30
export type PromptVariantKey = `${number}s`

export function promptTargetDurationSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function promptVariantDurationSeconds(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*s$/.test(value)) return null
  return promptTargetDurationSeconds(Number(value.slice(0, -1)))
}

export function promptVariantKey(target = DEFAULT_PROMPT_TARGET_DURATION_SECONDS): PromptVariantKey {
  const seconds = promptTargetDurationSeconds(target)
  if (seconds === null) throw new Error('目标时长须为正整数秒')
  return `${seconds}s`
}

export function promptVariantKeys(variants: unknown): PromptVariantKey[] {
  if (!variants || typeof variants !== 'object' || Array.isArray(variants)) return []
  const keys = Object.keys(variants)
  if (keys.some(key => promptVariantDurationSeconds(key) === null)) return []
  return keys.sort((a, b) => Number(a.slice(0, -1)) - Number(b.slice(0, -1))) as PromptVariantKey[]
}

/** Historical v3 records can recover their preference from their sole saved key. */
export function selectedPromptVariant(input: { target_duration_seconds?: unknown; variants?: unknown }): {
  key: PromptVariantKey; targetDurationSeconds: number
} | null {
  const keys = promptVariantKeys(input.variants)
  if (keys.length !== 1) return null
  const seconds = promptVariantDurationSeconds(keys[0])!
  if (input.target_duration_seconds !== undefined && promptTargetDurationSeconds(input.target_duration_seconds) !== seconds) return null
  return { key: keys[0], targetDurationSeconds: seconds }
}

export function promptVariantLabel(key: PromptVariantKey): string {
  const seconds = promptVariantDurationSeconds(key)
  if (seconds === null) throw new Error('提示词版本须为正整数秒')
  return `${seconds}秒版`
}
