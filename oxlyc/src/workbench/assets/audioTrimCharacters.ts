import { invalidFilenameCharacters } from '../../../electron/shared/textCharacters'
import { buildCharacterGroups } from '../dramaAssets/characterLooks'
import type { LibraryDocument } from '../dramaAssets/librarySession'

export const AUDIO_NAME_LIMIT = 90

/** Same roles as the character board, including looks with no finished image.
 * This picker only names a file, so identical display names need one option. */
export function audioTrimCharacters(doc: LibraryDocument): string[] {
  const names = new Set<string>()
  for (const group of buildCharacterGroups(doc, [])) {
    const name = group.name.trim()
    if (name && !group.ambiguousRole) names.add(name)
  }
  return [...names]
}

export function characterVoiceName(character: string, suffix: string) {
  // The library can display a primary name and aliases together, e.g. 林岚 / 阿岚.
  const primary = character.split(/\s+[/／]\s+/u, 1)[0].trim().replace(invalidFilenameCharacters, '_').replace(/\s+/g, ' ')
  let stem = primary.slice(0, AUDIO_NAME_LIMIT - suffix.length)
  if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1)
  return stem.trimEnd() + suffix
}
