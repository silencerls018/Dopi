import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/** The browser build ships separately from the embedded desktop renderer in Hermes 1.x. */
export function hasOfficialWebapp(desktop: string): boolean {
  try {
    const root = path.join(desktop, 'webapp')
    const receipt = JSON.parse(readFileSync(path.join(root, 'hermes-build.json'), 'utf8'))
    const html = readFileSync(path.join(root, 'index.html'), 'utf8')
    const entry = html.match(/<script\b[^>]*\bsrc="\.\/(assets\/[\w.-]+\.js)"/)?.[1]
    return receipt.schema === 1 && receipt.product === 'webapp' && /^[a-f0-9]{64}$/.test(receipt.outputHash) &&
      !!entry && statSync(path.join(root, entry)).isFile()
  } catch { return false }
}
