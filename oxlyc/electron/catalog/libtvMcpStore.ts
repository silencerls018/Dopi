import fs from 'node:fs'
import path from 'node:path'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { getSettingsRoot } from '../settings/settingsRoot'
import { writeJsonFileAtomic } from '../jsonFile'
import { decryptApiKeyRecord, makeApiKeyRecordFromPlain, cacheApiKeyRecords, type ApiKeyRecord } from './secrets'

export const LIBTV_MCP_URL = 'https://mcp.liblib.tv/mcp'
export type LibtvMcpCredentials = {
  redirectUrl: string
  client?: OAuthClientInformationMixed
  tokens?: OAuthTokens
  expiresAt?: number
}
type Stored = { enabled: boolean; credentials?: ApiKeyRecord }
const file = () => path.join(getSettingsRoot(), 'libtv-mcp.json')

function read(): Stored {
  try {
    const stored = JSON.parse(fs.readFileSync(file(), 'utf8')) as Stored | null
    return stored && typeof stored === 'object' ? stored : { enabled: false }
  } catch { return { enabled: false } }
}

export function libtvMcpEnabled(): boolean { return read().enabled === true }

export function readLibtvMcpCredentials(): LibtvMcpCredentials | undefined {
  try {
    const text = decryptApiKeyRecord(read().credentials)
    const value = text ? JSON.parse(text) as LibtvMcpCredentials : undefined
    return value && typeof value.redirectUrl === 'string' && typeof value.tokens?.access_token === 'string' ? value : undefined
  } catch { return undefined }
}

/** An enabled preference can outlive OAuth token invalidation. Never advertise
 * an unauthenticated server to every profile during native gateway discovery. */
export function libtvMcpConfigured(): boolean {
  return libtvMcpEnabled() && !!readLibtvMcpCredentials()
}

export function initializeLibtvMcpKeys(): Promise<void> {
  return cacheApiKeyRecords('libtv', [read().credentials])
}

export async function saveLibtvMcpCredentials(credentials: LibtvMcpCredentials, check?: () => void): Promise<void> {
  const now = new Date().toISOString()
  const encrypted = await makeApiKeyRecordFromPlain(JSON.stringify(credentials), 'libtv-mcp-oauth', true, now, now)
  check?.()
  writeJsonFileAtomic(file(), { ...read(), credentials: encrypted })
  await cacheApiKeyRecords('libtv', [encrypted])
}

export function setLibtvMcpEnabled(enabled: boolean): void {
  writeJsonFileAtomic(file(), { ...read(), enabled })
}

/** Disconnect only this application's MCP authorization; CLI credentials are untouched. */
export function clearLibtvMcpCredentials(): void {
  writeJsonFileAtomic(file(), { enabled: false })
  void cacheApiKeyRecords('libtv', [])
}
