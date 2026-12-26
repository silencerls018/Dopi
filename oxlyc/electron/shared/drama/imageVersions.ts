type ProjectImage = { projectId: string; url: string; mediaKey?: string; uploadBatch?: string }
export type DramaImageVersions<T extends ProjectImage = ProjectImage> = {
  selected?: T
  /** The user returned the final to candidates. A single remaining candidate is not the default. */
  finalDemoted?: true
  provisional?: T
  history?: readonly T[]
  /** Rendered turnaround media key → the approved source image's media key. */
  turnaroundSources?: Readonly<Record<string, string>>
}

export function isFinalDramaTurnaround(record?: DramaImageVersions): boolean {
  const key = record?.selected?.mediaKey
  return !!(key && record.turnaroundSources && Object.prototype.hasOwnProperty.call(record.turnaroundSources, key) && record.turnaroundSources[key])
}

/** Rebuild turnarounds from the approved original, even after picking a rendered sheet. */
export function dramaTurnaroundBase<T extends ProjectImage>(record?: DramaImageVersions<T>): T | undefined {
  const selected = record?.selected
  if (!selected || !isFinalDramaTurnaround(record)) return selected
  const key = selected.mediaKey && record?.turnaroundSources?.[selected.mediaKey]
  return [selected, record?.provisional, ...(record?.history ?? [])]
    .find(image => image?.mediaKey === key && image?.projectId === selected.projectId)
}

export function effectiveDramaImage<T extends ProjectImage>(record?: DramaImageVersions<T>): T | undefined {
  return isFinalDramaTurnaround(record) ? record?.selected : record?.provisional ?? record?.selected
}

export function dramaCardImage<T extends ProjectImage>(record?: DramaImageVersions<T>) {
  if (isFinalDramaTurnaround(record)) return { image: record?.selected, role: 'turnaround' as const, label: '正式三视图' }
  const history = record?.history
  let cover = history?.[0]
  // A new upload is one group. Its first numbered image is the cover unless the user picked another.
  if (history && cover?.uploadBatch) {
    for (let i = 1; i < history.length && history[i].uploadBatch === cover.uploadBatch; i++) cover = history[i]
  }
  const image = record?.provisional ?? record?.selected ?? cover
  if (record?.provisional) return { image, role: 'provisional' as const, label: '暂用图' }
  if (record?.selected) return { image, role: 'selected' as const, label: '定稿图' }
  return image ? { image, role: 'candidate' as const, label: '候选图' } : { image, role: 'empty' as const, label: '暂无图片' }
}

const imageId = (image: ProjectImage) => JSON.stringify([image.projectId, image.mediaKey || image.url])

/** Keep the current image first and recent groups near it, preserving order within each upload. */
export function galleryImageOrder<T extends { current: boolean; image: ProjectImage }>(versions: readonly T[]) {
  const result = versions.filter(version => version.current)
  const alternatives = versions.filter(version => !version.current)
  let end = alternatives.length
  while (end) {
    let start = end - 1
    const batch = alternatives[start].image.uploadBatch
    if (batch) while (start && alternatives[start - 1].image.uploadBatch === batch) start--
    for (let i = start; i < end; i++) result.push(alternatives[i])
    end = start
  }
  return result
}

export function dramaReservedAssetNames(assets: readonly { name: string; archived?: boolean }[]) {
  return new Set(assets.filter(asset => !asset.archived).map(asset => asset.name))
}

/** History is stored newest first. Number the alternatives in creation order so a new image appends a suffix. */
export function namedDramaImages<T extends ProjectImage>(assetName: string, record?: DramaImageVersions<T>, reservedNames?: ReadonlySet<string>) {
  const current = effectiveDramaImage(record)
  const currentId = current && imageId(current)
  const selectedId = record?.selected && imageId(record.selected)
  const provisionalId = !isFinalDramaTurnaround(record) && record?.provisional && imageId(record.provisional)
  const images = new Map<string, T>()
  for (const image of [record?.selected, record?.provisional, ...(record?.history ?? [])].reverse()) {
    if (image) images.set(imageId(image), image)
  }
  if (currentId) images.delete(currentId)
  const ordered = [...(current ? [current] : []), ...images.values()]
  let suffix = 0
  return ordered.map(image => {
    const id = imageId(image)
    const role = id === provisionalId ? 'provisional' as const : id === selectedId ? 'selected' as const : 'candidate' as const
    let name = assetName
    if (id !== currentId) {
      do { name = assetName + '-' + ++suffix } while (reservedNames?.has(name))
    }
    return { image, role, current: id === currentId, name }
  })
}
