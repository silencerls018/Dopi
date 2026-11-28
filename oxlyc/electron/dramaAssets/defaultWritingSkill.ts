import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { loadNativeSkillPackage } from '../ai/nativeCanvas/skillPackage'

export const directorFolder = 'cinematic-director'

const exists = (file: string) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false }))

/** A single staged seed is shared by concurrent app processes. Consuming it records
 * the installation even when the user later removes the entire editable library. */
export function provisionDefaultWritingDirectory(settings: string): string {
  const directory = path.resolve(settings, 'writing-skills')
  fs.mkdirSync(directory, { recursive: true })
  const target = path.join(directory, directorFolder)
  const state = path.join(settings, '.writing-skill-seed-v1')
  const pending = path.join(state, directorFolder)
  if (!exists(state)) {
    const stage = fs.mkdtempSync(path.join(settings, '.writing-skill-setup-'))
    try {
      // Keeps the state directory nonempty after publication, so a later rename from
      // another process cannot replace the completed transaction on POSIX.
      fs.writeFileSync(path.join(stage, 'version'), '1\n')
      if (!exists(target)) {
        const source = path.join(app.getAppPath(), 'resources', 'writing-skills', directorFolder)
        const pkg = loadNativeSkillPackage(source)
        for (const { relativePath, bytes } of pkg.files) {
          const file = path.join(stage, directorFolder, relativePath)
          fs.mkdirSync(path.dirname(file), { recursive: true })
          fs.writeFileSync(file, bytes)
        }
      }
      try { fs.renameSync(stage, state) }
      catch (error) { if (!exists(state)) throw error }
    } finally { fs.rmSync(stage, { force: true, recursive: true }) }
  }
  if (!exists(pending)) return directory
  if (!exists(target)) {
    try { fs.renameSync(pending, target); return directory }
    catch (error) {
      if (!exists(pending)) return directory
      if (!exists(target)) throw error
    }
  }
  // A previous installation or the user populated the destination first. Retire
  // our own pending copy without ever traversing or modifying the destination.
  const unused = path.join(state, 'unused-seed')
  try { fs.renameSync(pending, unused) }
  catch (error) { if (!exists(pending)) return directory; throw error }
  fs.rmSync(unused, { recursive: true, force: true })
  return directory
}
