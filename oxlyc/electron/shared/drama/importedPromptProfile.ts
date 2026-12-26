import type { PromptProfile } from './originalBreakdownMerge'

export const templateSource = 'asset:authored-template'

/** Manual rules from the analysis and rewrite tools predate a shared source label. */
export function isUserPromptTemplate(profile?: PromptProfile) {
  return profile?.mode === 'external' && !profile.promptSkillId &&
    (profile.source === '用户自定义模板' || profile.source === '本次写词规则' || profile.source === '本次指定的写词规则')
}

function entry(value: unknown, key: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return
  return (value as Record<string, unknown>)[key]
}

/** A mixed master table can have a different author for each asset. */
export function importedPromptProfile(meta: unknown, category: string, name: string): PromptProfile | undefined {
  const override = entry(entry(entry(meta, 'asset_prompt_profiles'), category), name)
  const value = override ?? entry(meta, 'prompt_profile')
  const mode = entry(value, 'mode')
  const source = entry(value, 'source')
  const fingerprint = entry(value, 'fingerprint')
  const promptSkillId = entry(value, 'promptSkillId')
  if ((mode === 'external' || mode === 'builtin') && typeof source === 'string' && typeof fingerprint === 'string') {
    return { mode, source, fingerprint, ...(typeof promptSkillId === 'string' && { promptSkillId }) }
  }
}
