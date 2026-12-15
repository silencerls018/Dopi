import { useEffect, useState } from 'react'
import { isDramaImageKey } from '../../../electron/shared/drama/managedImageKey'
import { buildOxlycLocalAssetUrl, parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'

type SameImage = (left: string, right: string) => boolean
const exact: SameImage = (left, right) => !!left && left === right
const maxImageBytes = 64 * 1024 * 1024
// Project-tree drops keep their workspace path. Older .bin keys can still point at
// a repaired PNG or JPEG through the local protocol. Require an image response below.
const imageFolder = /^(?:\.oxlyc\/media\/|assets\/(?:imported|generated)\/|[^./][^/]*\/images\/|素材\/|成果\/|全剧资产原图\/|exports\/)/i
const imageExtension = /\.(?:png|jpe?g|webp|gif|avif|bmp|bin)$/i

function localImageKey(projectId: string, url: string) {
  const target = parseOxlycLocalAssetUrl(url)
  if (!target || target.projectId !== projectId || /[\\/\p{Cc}]/u.test(projectId) || projectId === '.' || projectId === '..') return
  const key = target.relativePath
  if (/[:\p{Cc}]/u.test(key) || /\/\./.test(key)) return
  if (!isDramaImageKey(key) && !(imageFolder.test(key) && imageExtension.test(key))) return
  try {
    if (buildOxlycLocalAssetUrl(projectId, key) === url) return key
  } catch { /* Malformed project or file name. */ }
}

/** Only compare local image bytes from this shot. The local protocol follows managed-media moves. */
export async function readSceneImageIdentity(projectId: string, urls: readonly string[], signal: AbortSignal): Promise<SameImage> {
  const originals = new Map<string, string>()
  const copies: string[] = []
  for (const url of new Set(urls)) {
    const key = localImageKey(projectId, url)
    if (!key) continue
    if (isDramaImageKey(key)) originals.set(key.split('/')[2].split('.')[0], url)
    else copies.push(url)
  }
  if (!copies.length || copies.length + originals.size < 2) return exact

  // Bound I/O and peak memory even for unusually large shots. Unverified rows stay separate.
  let budget = 2 * maxImageBytes
  const digests = new Map<string, string>()
  async function verify(url: string, expected?: string) {
    if (signal.aborted || !budget) return
    try {
      const response = await fetch(url, { signal, redirect: 'error', cache: 'no-store' })
      const size = Number(response.headers.get('Content-Length'))
      if (response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('image/') ||
          !Number.isSafeInteger(size) || size <= 0 || size > Math.min(budget, maxImageBytes)) {
        await response.body?.cancel()
        return
      }
      budget -= size
      const bytes = await response.arrayBuffer()
      if (signal.aborted || bytes.byteLength !== size) return
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
      if (!signal.aborted && (!expected || expected === hex)) digests.set(url, hex)
    } catch { /* An unreadable or interrupted reference cannot establish equivalence. */ }
  }
  for (const url of copies.slice(0, 32)) {
    await verify(url)
    // Library keys encode the original digest. Only open a matching original, and verify
    // that it still exists with that content before hiding a choice in the UI.
    const hash = digests.get(url)
    if (!hash) continue
    const original = originals.get(hash)
    if (original) {
      originals.delete(hash)
      await verify(original, hash)
    }
  }
  if (signal.aborted || digests.size < 2) return exact
  return (left, right) => exact(left, right) || digests.has(left) && digests.get(left) === digests.get(right)
}

export function useSceneImageIdentity(projectId: string, urls: readonly string[]): SameImage {
  const key = JSON.stringify([...new Set(urls.filter(url => url.startsWith('oxlyc-local://asset/')))].sort())
  const [result, setResult] = useState<{ projectId: string; key: string; same: SameImage }>()
  useEffect(() => {
    const controller = new AbortController()
    void readSceneImageIdentity(projectId, JSON.parse(key), controller.signal).then(same => {
      if (!controller.signal.aborted) setResult({ projectId, key, same })
    })
    return () => controller.abort()
  }, [projectId, key])
  return result?.projectId === projectId && result.key === key ? result.same : exact
}
