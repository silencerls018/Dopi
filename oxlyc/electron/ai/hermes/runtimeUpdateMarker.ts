import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export type HermesRuntimeUpdateMarker = {
  sha: string
  version: string
  source?: string
}

export function hermesRuntimeUpdateMarkerPath(pythonExecutable: string): string {
  const venvRoot = path.dirname(path.dirname(path.resolve(pythonExecutable)))
  return path.join(venvRoot, '.oxlyc-hermes-runtime-update.json')
}

export function usesUpdatedHermesPackage(pythonExecutable: string): boolean {
  return existsSync(hermesRuntimeUpdateMarkerPath(pythonExecutable))
}

export function readHermesRuntimeUpdateMarker(pythonExecutable: string): HermesRuntimeUpdateMarker | null {
  try {
    const value = JSON.parse(readFileSync(hermesRuntimeUpdateMarkerPath(pythonExecutable), 'utf8')) as Record<string, unknown>
    const sha = typeof value.sha === 'string' ? value.sha.trim().toLowerCase() : ''
    const version = typeof value.version === 'string' ? value.version.trim() : ''
    if (!/^[a-f0-9]{40}$/u.test(sha) || !version) return null
    return {
      sha,
      version,
      ...(typeof value.source === 'string' && value.source ? { source: value.source } : {}),
    }
  } catch {
    return null
  }
}
