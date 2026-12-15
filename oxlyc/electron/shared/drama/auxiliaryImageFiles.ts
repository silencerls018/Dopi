type Inputs = {
  turnaroundSources?: Record<string, string>
  externalReferences?: Record<string, { mediaKey: string; name: string; projectId?: string }>
  sourcesByImage?: Record<string, readonly { mediaKey: string; sourceName: string; pinned?: boolean; role?: string }[]>
}

/** Names for images referenced by the library outside its selected and candidate versions. */
export function dramaAuxiliaryImageFiles(assetName: string, record?: Inputs) {
  const files: { mediaKey: string; name: string; projectId?: string }[] = []
  const add = (mediaKey: string, role: string, source = '', projectId?: string) => {
    const label = source.trim()
    const meaningful = label && label !== role && label !== assetName &&
      !/^[a-z]+:|[\\/]|^[a-f0-9]{64}(?:\.[a-z0-9]+)?$/i.test(label)
    files.push({ mediaKey, name: [assetName, role, meaningful && label].filter(Boolean).join(' · '), projectId })
  }
  for (const [sheet, base] of Object.entries(record?.turnaroundSources ?? {})) {
    add(base, '三视图底图')
    add(sheet, '角色三视图')
  }
  for (const [name, ref] of Object.entries(record?.externalReferences ?? {})) {
    add(ref.mediaKey, '参考图', name || ref.name, ref.projectId)
  }
  for (const refs of Object.values(record?.sourcesByImage ?? {})) {
    for (const ref of refs) if (ref.pinned) add(ref.mediaKey, ref.role === 'outfit' ? '服装参考图' : '参考图', ref.sourceName)
  }
  return files
}
