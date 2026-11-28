/** A content address, never an unrestricted filesystem path or an installed agent Skill. */
export function isBoundWritingSkillId(id: unknown): id is `writing-bound:${string}` {
  return typeof id === 'string' && /^writing-bound:[a-f0-9]{64}$/.test(id)
}
