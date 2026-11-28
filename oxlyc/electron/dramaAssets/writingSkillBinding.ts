import { describeBoundWritingSkill, isBoundWritingSkillId, readBoundWritingSkillPackage, snapshotWritingSkill } from '../ai/nativeCanvas/boundWritingSkills'
import { legacyWritingFingerprint, readWritingSkillPackage } from './skillBinding'

export { readBoundWritingSkillPackage } from '../ai/nativeCanvas/boundWritingSkills'

export function bindWritingSkillPackage(id: string, expectedFingerprint?: string) {
  const binding = isBoundWritingSkillId(id) ? describeBoundWritingSkill(id) : snapshotWritingSkill(readWritingSkillPackage(id))
  if (expectedFingerprint !== undefined && binding.fingerprint !== expectedFingerprint &&
      legacyWritingFingerprint(readBoundWritingSkillPackage(binding.id).files) !== expectedFingerprint) {
    throw new Error('写词 Skill 与原任务记录的版本不同，请重新选择。')
  }
  return binding
}
