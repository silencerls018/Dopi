import type { Rollup } from 'vite'

type Graph = Parameters<Rollup.GetManualChunk>[1]
const tabler = '@tabler/icons-react'
const modules = '/@tabler/icons-react/dist/esm/'
const barrel = '/src/vendor/tablerIcons.ts'

// Tabler imports all go through src/vendor/tablerIcons.ts. Its re-exports alone
// cannot tell us which icons the library actually uses. Follow static imports from
// the two launch entries, stopping at the barrel and at dynamic import boundaries.
function libraryIcons({ getModuleIds, getModuleInfo }: Graph): Set<string> {
  const names = new Set<string>()
  const pending = new Set<string>()
  let exportsBySource: Record<string, string[]> = {}
  for (const id of getModuleIds()) {
    if (id.endsWith(barrel)) {
      exportsBySource = getModuleInfo(id)?.exportedBindings ?? {}
    }
    if (id.endsWith('/src/workbench/OxlycStudioApp.tsx') || getModuleInfo(id)?.isEntry) pending.add(id)
  }
  for (const id of pending) {
    if (id.includes('/node_modules/') || id.endsWith(barrel)) continue
    const info = getModuleInfo(id)
    if (!info) continue
    for (const dep of info.importedIds) pending.add(dep)
    if (!info.importedIds.some(dep => dep.endsWith(barrel))) continue
    for (const node of info.ast?.body ?? []) {
      if (node.type !== 'ImportDeclaration') continue
      const source = node.source.value
      if (typeof source !== 'string' || (source !== tabler && !/\/vendor\/tablerIcons(?:\.ts)?$/.test(source))) continue
      for (const spec of node.specifiers) {
        if (spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier') names.add(spec.imported.name)
      }
    }
  }
  return new Set(Object.keys(exportsBySource).filter(source =>
    exportsBySource[source].some(name => names.has(name))))
}

export function createIconChunks(): Rollup.GetManualChunk {
  const builds = new WeakMap<Graph['getModuleInfo'], Set<string>>()
  return (id, graph) => {
    if (!id.includes(modules)) return
    // Shared icon factory must never pull workbench icons into the first screen.
    if (!id.includes(modules + 'icons/')) return 'library-icons'
    let initial = builds.get(graph.getModuleInfo)
    if (!initial) {
      initial = libraryIcons(graph)
      builds.set(graph.getModuleInfo, initial)
    }
    return initial.has(id.slice(id.lastIndexOf(tabler))) ? 'library-icons' : 'workbench-icons'
  }
}
