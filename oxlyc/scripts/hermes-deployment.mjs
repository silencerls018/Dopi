import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryApi = 'https://api.github.com/repos/NousResearch/hermes-agent'

export function compareReleaseVersions(a, b) {
  const parse = value => /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value || '')?.slice(1).map(Number)
  const left = parse(a), right = parse(b)
  if (!left || !right) return null
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return Math.sign(left[i] - right[i])
  return 0
}

export function deploymentReleasePath(bundleRoot) {
  return path.join(bundleRoot, '.runtime/hermes-deployment.json')
}

function validRelease(value) {
  return value && /^\d+\.\d+\.\d+$/.test(value.version || '') && /^[a-f0-9]{40}$/.test(value.sha || '')
}

export function readDeploymentRelease(bundleRoot) {
  try {
    const value = JSON.parse(fs.readFileSync(deploymentReleasePath(bundleRoot), 'utf8'))
    return value.schema === 1 && validRelease(value) ? value : null
  } catch { return null }
}

export function parseOfficialRelease(release, commit) {
  if (!release || release.draft === true || release.prerelease === true) throw new Error('Hermes Release must be a published stable release')
  const tagName = release.tag_name
  if (typeof tagName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tagName)) throw new Error('Invalid Hermes release tag')
  // Older official tags used dates; the product version is in the release title.
  const version = [release.name, tagName].flatMap(value => [...String(value || '').matchAll(/\bv?(\d{1,3}\.\d+\.\d+)\b/g)]).at(0)?.[1]
  const result = { version, sha: commit?.sha, tagName }
  if (!validRelease(result)) throw new Error('Hermes release has no valid product version or commit')
  return result
}

async function officialJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'oxlyc-hermes-bootstrap' },
    signal: AbortSignal.timeout(20_000), redirect: 'error',
  })
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)
  return response.json()
}

/** Fresh installs use the approved pin. Only an explicit refresh follows official releases. */
export async function ensureDeploymentRelease(bundleRoot, { refresh = false, fetchImpl = fetch, onProgress = console.error } = {}) {
  const pins = ['hermes-runtime.json', 'hermes-desktop.json'].map(name => JSON.parse(fs.readFileSync(path.join(bundleRoot, 'oxlyc', name), 'utf8')))
  if (pins.some(pin => !validRelease(pin))) throw new Error('Invalid Hermes deployment manifests')
  if (pins.some(pin => pin.sha !== pins[0].sha || pin.version !== pins[0].version)) throw new Error('Hermes Agent and Desktop must pin the same approved release')
  const minimum = pins[0]
  const previous = readDeploymentRelease(bundleRoot)
  if (!refresh && previous && (compareReleaseVersions(previous.version, minimum.version) > 0
    || (previous.version === minimum.version && previous.sha === minimum.sha))) return previous
  let official
  if (refresh) {
    onProgress('Checking the latest official stable Hermes release for the Agent and embedded Desktop…')
    try {
      if (fetchImpl === globalThis.fetch) {
        const { initializeSystemTlsTrust } = await import('../electron/systemTls.ts')
        initializeSystemTlsTrust()
      }
      const release = await officialJson(`${repositoryApi}/releases/latest`, fetchImpl)
      // Validate the tag before constructing another request. target_commitish may be "main".
      parseOfficialRelease(release, { sha: minimum.sha })
      const commit = await officialJson(`${repositoryApi}/commits/${encodeURIComponent(release.tag_name)}`, fetchImpl)
      official = parseOfficialRelease(release, commit)
    } catch (error) {
      throw new Error(`无法确认 Hermes 官方最新稳定版，请检查网络后重试。现有版本选择未改变。${error.message}`)
    }
  }
  const selected = [previous, minimum, official].filter(Boolean).reduce((a, b) => compareReleaseVersions(b.version, a.version) >= 0 ? b : a)
  if (previous?.sha === selected.sha && previous.version === selected.version) return previous
  const result = { schema: 1, channel: refresh ? 'latest' : 'stable', version: selected.version, sha: selected.sha,
    ...(selected.tagName ? { tagName: selected.tagName } : {}), resolvedAt: new Date().toISOString() }
  const file = deploymentReleasePath(bundleRoot)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(result, null, 2) + '\n', 'utf8')
  fs.renameSync(`${file}.tmp`, file)
  onProgress(`Selected Hermes ${result.version} (${result.sha.slice(0, 12)}) for the Agent and embedded Desktop.`)
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  try { await ensureDeploymentRelease(root, { refresh: process.argv.includes('--refresh') }) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
