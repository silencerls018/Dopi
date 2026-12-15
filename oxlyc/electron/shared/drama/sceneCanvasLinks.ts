type ShotNode = { kind?: string; title?: string }
export type SceneCanvasEntry = { id: string; name: string; snapshot?: { nodes?: readonly ShotNode[] } | null }
const sceneNumber = (name: string) =>
  /^\d+(?:-\d+)*$/.test(name)
    ? name
        .split('-')
        .map((n) => n.replace(/^0+(?=\d)/, ''))
        .join('-')
    : name

/** Accept screenplay slates like “1-2 宴会厅 · 镜1” as well as explicit scene labels.
 * A lone shot number or a timed beat such as “1–2 秒” does not identify a scene. */
export function videoScene(node: ShotNode): string | undefined {
  if (node?.kind !== 'video' || typeof node.title !== 'string') return undefined
  const title = node.title.trimStart().normalize('NFKC').replace(/[–—]/gu, '-')
  const labelled = /^(?:SC(?:ENE)?\.?\s*[-#]?\s*|第\s*(?=[\d-]+\s*场)|场次\s*:?\s*)(\d+(?:-\d+)*)(?:\s*场|(?=$|[\s·|:、]))/iu.exec(title)
  if (labelled) return sceneNumber(labelled[1])
  const slate = /^(\d+-\d+)(?=$|[\s·|、]|:(?!\d))/u.exec(title)
  if (!slate || /^\s*(?:秒|分钟|帧|(?:s|secs?|seconds?|mins?|minutes?|fps)\b)/iu.test(title.slice(slate[0].length))) return undefined
  return sceneNumber(slate[1])
}

export function uniqueVideoScene(nodes?: readonly ShotNode[]): string | undefined {
  const scenes = new Set<string>()
  for (const node of nodes || []) {
    const scene = videoScene(node)
    if (scene) scenes.add(scene)
  }
  return scenes.size === 1 ? [...scenes][0] : undefined
}

export function conflictingVideoScene(sceneId: string, shotScene?: string): boolean {
  if (!shotScene || !/^\d+(?:-\d+)*$/.test(sceneId)) return false
  const key = sceneNumber(sceneId)
  return key.split('-').length === shotScene.split('-').length && key !== shotScene
}

export function linkKnownCanvases(
  scenes: readonly { id: string }[],
  entries: readonly SceneCanvasEntry[],
  prior: Record<string, string> = {},
) {
  const valid = new Set(entries.map((e) => e.id))
  const links: Record<string, string> = Object.create(null)
  for (const { id } of scenes) {
    if (Object.prototype.hasOwnProperty.call(prior, id)) links[id] = valid.has(prior[id]) ? prior[id] : ''
  }
  const assigned = new Set(Object.values(links))
  for (const scene of scenes) {
    if (Object.prototype.hasOwnProperty.call(links, scene.id)) continue
    const key = sceneNumber(scene.id)
    const exact = entries.filter((c) => c.name === scene.id)
    const candidates = exact.length
      ? exact
      : scenes.filter((s) => sceneNumber(s.id) === key).length === 1
        ? entries.filter((c) => sceneNumber(c.name) === key)
        : []
    if (candidates.length === 1 && !assigned.has(candidates[0].id)) {
      if (conflictingVideoScene(scene.id, uniqueVideoScene(candidates[0].snapshot?.nodes))) {
        links[scene.id] = ''
        continue
      }
      links[scene.id] = candidates[0].id
      assigned.add(candidates[0].id)
    }
  }
  return links
}
