import { parseOxlycLocalAssetUrl } from '../oxlycLocalAssetUrl'

type CompareImages = (projectId: string, urls: readonly string[]) => Promise<string[][]>

/** Hand-written slot numbers are positional. Only structured chips can safely follow a reordered file. */
export function hasExplicitImageNumbers(prompt: string): boolean {
  return /@(?:image|img|图(?:片)?|参考图(?:片)?)\s*\d/iu.test(prompt.replace(/@\[asset:[^\]\r\n]+\]/gu, '').normalize('NFKC'))
}

/** Only project files can be compared locally. Keep the caller's preferred path regardless of IPC return order. */
export async function imageCopyMap(
  projectId: string,
  urls: readonly string[],
  compare?: CompareImages,
): Promise<ReadonlyMap<string, string>> {
  const copies = new Map<string, string>()
  if (!projectId || urls.length < 2) return copies
  const paths = new Map<string, string>()
  for (const url of urls) {
    const file = parseOxlycLocalAssetUrl(url)
    if (file?.projectId !== projectId) continue
    const previous = paths.get(file.relativePath)
    if (!previous) paths.set(file.relativePath, url)
    else if (previous !== url) copies.set(url, previous)
  }
  if (!compare || paths.size < 2) return copies
  const candidates = [...paths.values()]
  // A failed comparison must not drop an original reference or guess from a filename.
  let groups: string[][]
  try {
    groups = await compare(projectId, candidates)
  } catch {
    return copies
  }
  const groupsByUrl = new Map<string, string[]>()
  for (const group of groups) for (const url of group) groupsByUrl.set(url, group)
  const first = new Map<string[], string>()
  for (const url of candidates) {
    const group = groupsByUrl.get(url)
    if (!group) continue
    const original = first.get(group)
    if (original) copies.set(url, original)
    else first.set(group, url)
  }
  for (const [url, source] of copies) copies.set(url, copies.get(source) ?? source)
  return copies
}
