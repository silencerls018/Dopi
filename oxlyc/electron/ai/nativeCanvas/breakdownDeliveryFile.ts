import fs from 'node:fs'
import path from 'node:path'

const deliveryName = /^(?:dopi-segment|project_data|segment_[\w-]+_draft)\.json$/iu
const maxBytes = 8 * 1024 * 1024

function deliveries(workspace: string) {
  const files = new Map<string, string>()
  for (const entry of fs.readdirSync(workspace, { withFileTypes: true })) {
    if (!entry.isFile() || !deliveryName.test(entry.name)) continue
    const stat = fs.lstatSync(path.join(workspace, entry.name), { bigint: true, throwIfNoEntry: false })
    if (stat?.isFile() && stat.nlink === 1n) files.set(entry.name, [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'))
  }
  return files
}

/** A MiniMax turn can explicitly deliver the definitive JSON as a workspace file. */
export function watchBreakdownDelivery(workspace: string) {
  const before = deliveries(workspace)
  return (reply: string): string => {
    const updated = [...deliveries(workspace)].filter(([name, stamp]) => stamp !== before.get(name)
      && (name === 'dopi-segment.json' || reply.includes(name)))
    if (updated.length !== 1) return reply
    const file = path.join(workspace, updated[0][0])
    try {
      const fd = fs.openSync(file, 'r')
      try {
        const stat = fs.fstatSync(fd)
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || fs.realpathSync(file) !== path.join(fs.realpathSync(workspace), updated[0][0])) return reply
        const text = fs.readFileSync(fd, 'utf8').replace(/^\uFEFF/u, '')
        const parsed = JSON.parse(text)
        return parsed?.assets && Array.isArray(parsed.rows) && Array.isArray(parsed.scene_index) && parsed.source_check ? text : reply
      } finally { fs.closeSync(fd) }
    } catch { return reply }
  }
}
