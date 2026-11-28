import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ClientInstallProgress } from '../shared/canvasClientSetup'

/** Sample the vendor's private download directory. Do not walk extracted trees or read file contents. */
export function observeCliTransfers(root: string, emit: (progress: ClientInstallProgress) => void,
  assetSize: (name: string) => Promise<number | undefined>) {
  let stopped = false
  let timer: NodeJS.Timeout
  let previous = 0
  let previousTotal: number | undefined
  const sizes = new Map<string, number | undefined>()
  async function sample() {
    try {
      const roots = await fs.readdir(root, { withFileTypes: true })
      const directories = roots.filter(entry => entry.isDirectory() && entry.name !== 'npm-cache')
        .map(entry => path.join(root, entry.name))
      const cache = path.join(root, 'npm-cache', '_cacache', 'tmp')
      let bytes = 0, expected = 0, lengthsKnown = true
      for (const directory of [...directories, cache]) {
        const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => [])
        for (const entry of entries) {
          if (!entry.isFile() || directory !== cache && !/\.(?:zip|tgz|tar\.(?:gz|xz|zst))$/i.test(entry.name)) continue
          const stat = await fs.stat(path.join(directory, entry.name)).catch(() => null)
          if (!stat?.size) continue
          bytes += stat.size
          if (directory !== cache && !sizes.has(entry.name)) {
            sizes.set(entry.name, undefined)
            void assetSize(entry.name).then(size => sizes.set(entry.name, size)).catch(() => {})
          }
          const size = sizes.get(entry.name)
          if (size) expected += size
          else lengthsKnown = false
        }
      }
      const total = lengthsKnown && expected >= bytes ? expected : undefined
      if (!stopped && (bytes !== previous || total !== previousTotal)) {
        if (bytes && total !== bytes) emit({ phase: 'downloading', bytes, total })
        else if (previous || bytes) emit({ phase: 'installing' })
      }
      previous = bytes
      previousTotal = total
    } finally { if (!stopped) timer = setTimeout(() => { void sample().catch(() => {}) }, 750) }
  }
  timer = setTimeout(() => { void sample().catch(() => {}) }, 250)
  return () => { stopped = true; clearTimeout(timer) }
}
