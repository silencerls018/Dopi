import fs from 'node:fs'

/** For derived views of verified workspace files. null means all missing; undefined means unknown. */
export function fileStamp(...files: string[]): string | null | undefined {
  try {
    const parts = files.map(file => {
      const s = fs.statSync(file, { bigint: true, throwIfNoEntry: false })
      return s ? [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':') : ''
    })
    return parts.some(Boolean) ? parts.join('|') : null
  } catch {
    // Leave locked files and backup recovery to the normal reader.
    return undefined
  }
}
