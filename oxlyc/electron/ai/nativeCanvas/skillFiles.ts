export const NATIVE_SKILL_LIMITS = {
  files: 512, fileBytes: 8 * 1024 * 1024, totalBytes: 32 * 1024 * 1024,
  archiveBytes: 32 * 1024 * 1024, markdownBytes: 1024 * 1024, pathLength: 240, depth: 16,
} as const

export type NativeSkillFile = { relativePath: string; bytes: Uint8Array; executable?: boolean }

/** Use a portable subset: Windows aliases/ADS and case collisions are unsafe on other hosts too. */
export function validateSkillRelativePath(value: string): string {
  if (!value || value.length > NATIVE_SKILL_LIMITS.pathLength || /[\\:]/.test(value)
    || [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) throw new Error('Skill 包含不安全的文件路径')
  const segments = value.replace(/\/$/, '').split('/')
  if (segments.length > NATIVE_SKILL_LIMITS.depth || segments.some(part => !part || part === '.' || part === '..'
    || /[. ]$/.test(part) || /[<>"|?*]/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Skill 包含不安全的文件路径')
  }
  return segments.join('/')
}

export function validateSkillFileSet(files: NativeSkillFile[]): void {
  if (files.length > NATIVE_SKILL_LIMITS.files) throw new Error('Skill 文件数量超过限制（512 个）')
  const names = new Set<string>()
  let total = 0
  for (const file of files) {
    validateSkillRelativePath(file.relativePath)
    const key = file.relativePath.toLowerCase()
    if (names.has(key)) throw new Error('Skill 包含重名文件（不区分大小写）')
    names.add(key)
    total += file.bytes.byteLength
    if (file.bytes.byteLength > NATIVE_SKILL_LIMITS.fileBytes || total > NATIVE_SKILL_LIMITS.totalBytes) throw new Error('Skill 解压体积超过限制（单文件 8 MB，总计 32 MB）')
  }
  for (const key of names) {
    const parts = key.split('/')
    while (parts.length > 1) {
      parts.pop()
      if (names.has(parts.join('/'))) throw new Error('Skill 文件和文件夹路径冲突')
    }
  }
}
