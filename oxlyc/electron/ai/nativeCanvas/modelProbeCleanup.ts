import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/** Only our own temporary metadata workspace, never a native account or user project. */
export async function cleanupModelProbeDirectory(directory: string, agent: 'gemini' | 'minimax' | 'trae' | 'zcode'): Promise<void> {
  const target = path.resolve(directory), parent = path.resolve(os.tmpdir()), prefix = `oxlyc-${agent}-models-`
  if (path.dirname(target) !== parent || !path.basename(target).startsWith(prefix) || path.basename(target).length <= prefix.length) return
  try {
    // Windows children and scanners can retain file handles after the RPC host exits.
    // Callers deliberately do not await this: cleanup must not delay or replace metadata.
    await fs.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (error) {
    console.warn(`[native-canvas] ${agent} model probe cleanup deferred: ${(error as NodeJS.ErrnoException)?.code || 'unknown'}`)
  }
}
