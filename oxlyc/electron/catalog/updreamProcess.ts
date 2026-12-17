import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { isJsonRecord } from '../jsonUtils'
import { cliRecord } from './mediaCliContract'
import { runMediaProcess, safeMediaCliError } from './mediaCliProcess'
import { cacheApiKeyRecords, decryptApiKeyRecord, makeApiKeyRecordFromPlain, type ApiKeyRecord } from './secrets'
import { isUpdreamKey, isUpdreamTeamId } from './updreamContract'
import { UPDREAM_BASE_URL, updreamEnv, updreamInstallation, updreamRoot } from './updreamInstaller'

export { updreamRoot } from './updreamInstaller'
export type UpdreamIdentity = { apiKey: string; teamId: string; scope: string; baseUrl: string }
const accountFile = () => path.join(updreamRoot(), 'account.json')
export function hasUpdreamAccount() { return fs.existsSync(accountFile()) }

function accountRecord(): ApiKeyRecord | undefined {
  if (!hasUpdreamAccount()) return undefined
  const saved = JSON.parse(fs.readFileSync(accountFile(), 'utf8'))
  if (saved?.enc !== 'safeStorage' || saved.vendorKey !== 'updream-credentials' || !saved.apiKey) {
    throw new Error('Updream 本地授权记录损坏，请重新连接。')
  }
  return saved
}

let loading: { ciphertext: string; promise: Promise<void> } | undefined
export async function initializeUpdreamIdentity(force = false): Promise<void> {
  // Invalid or temporarily locked credentials must never prevent launching Dopi.
  let record: ApiKeyRecord | undefined
  try { record = accountRecord() } catch { return }
  if (!record || (!force && decryptApiKeyRecord(record))) return
  if (loading?.ciphertext === record.apiKey) return loading.promise
  const promise = cacheApiKeyRecords('updream', [record])
  loading = { ciphertext: record.apiKey, promise }
  try { await promise } finally { if (loading?.promise === promise) loading = undefined }
}

export function updreamIdentity(): UpdreamIdentity {
  const record = accountRecord()
  if (!record) return { apiKey: '', teamId: '', scope: '', baseUrl: UPDREAM_BASE_URL }
  const plain = decryptApiKeyRecord(record)
  if (!plain) throw new Error('暂时无法解锁 Updream 密钥，请解锁系统钥匙串后刷新。')
  const { apiKey, teamId, accountId } = JSON.parse(plain)
  return makeUpdreamIdentity(apiKey, teamId, accountId)
}

export function makeUpdreamIdentity(apiKey: string, teamId: string, accountId?: string): UpdreamIdentity {
  if (!isUpdreamKey(apiKey)) throw new Error('请输入以 sk- 开头的 Updream API 密钥。')
  if (!isUpdreamTeamId(teamId)) throw new Error('团队 ID 应为正整数，个人空间请留空。')
  // A verified account ID survives key rotation. No directory is shared across workspaces.
  const scope = createHash('sha256').update(JSON.stringify(['updream', accountId || apiKey, teamId])).digest('hex')
  return { apiKey, teamId, scope, baseUrl: UPDREAM_BASE_URL }
}

export async function saveUpdreamAccount(identity: UpdreamIdentity, accountId: string, beforeCommit: () => void) {
  const { apiKey, teamId } = identity
  const now = new Date().toISOString()
  const record = await makeApiKeyRecordFromPlain(JSON.stringify({ apiKey, teamId, accountId }), 'updream-credentials', true, now, now)
  beforeCommit()
  writeJsonFileAtomic(accountFile(), record)
  await cacheApiKeyRecords('updream', [record])
}

export async function clearUpdreamAccount() {
  fs.rmSync(accountFile(), { force: true })
  await cacheApiKeyRecords('updream', [])
}

export function assertUpdreamIdentity(scope: string): UpdreamIdentity {
  const current = updreamIdentity()
  if (!scope || scope !== current.scope) throw new Error('Updream 账号或空间已变更，请刷新连接后重试。')
  return current
}

export function safeUpdreamError(value: unknown) {
  return safeMediaCliError(value).replace(/\bsk-[^\s，。]+/gi, '[redacted]')
}

export class UpdreamCommandError extends Error {
  constructor(message: string, public code: string, public data: Record<string, unknown> = {}) {
    super(safeUpdreamError(message))
  }
}

export async function runUpdreamCli(
  args: string[],
  identity: UpdreamIdentity,
  timeoutMs = 60_000,
): Promise<Record<string, unknown>> {
  const installation = await updreamInstallation()
  if (!installation || installation.needsUpdate) throw new Error('请先在设置中安装或更新 Updream 官方组件。')
  if (!identity.apiKey || identity.baseUrl !== UPDREAM_BASE_URL) throw new Error('请先连接 Updream 官方账号。')
  if (args.some(arg => /^--(?:base-url|api-key|team)(?:=|$)/.test(arg))) throw new Error('Updream 连接参数必须由当前账号提供。')
  // Checking the executable is asynchronous. A logout or key change can occur before spawning a write.
  const action = args[0] === '--project' ? args[2] : args[0]
  if (action === 'generate' || action === 'asset' || action === 'project' && args[1] === 'create') {
    if (assertUpdreamIdentity(identity.scope).apiKey !== identity.apiKey) throw new Error('Updream 密钥已更新，请重试。')
  }
  const env = updreamEnv()
  env.UPDREAM_API_KEY = identity.apiKey
  const command = identity.teamId ? ['--team', identity.teamId, ...args] : args
  const result = await runMediaProcess(installation.binary, command, { env, timeoutMs, cwd: updreamRoot() })
  let payload: unknown
  try {
    // The official binary prints numeric snowflake IDs losslessly. Preserve them through JS parsing.
    payload = JSON.parse(result.stdout, (key, value, context?: { source: string }) =>
      /^(?:id|project_id|user_id|team_id|node_id|asset_id)$/.test(key) && typeof value === 'number' &&
      !Number.isSafeInteger(value) && context?.source ? context.source : value)
  } catch {
    throw new UpdreamCommandError('Updream 组件未返回可识别的 JSON，请检查组件版本或系统网络。', 'PROTOCOL_ERROR')
  }
  if (!isJsonRecord(payload) || payload.schema !== 'updream.cli/v1') {
    throw new UpdreamCommandError('Updream 组件响应版本不兼容，请检查更新。', 'PROTOCOL_ERROR')
  }
  if (result.code !== 0 || payload.ok !== true) {
    const error = cliRecord(payload.error)
    const code = typeof error.code === 'string' ? error.code : 'PROTOCOL_ERROR'
    const fields = { ...cliRecord(payload.data), ...cliRecord(error.data) }
    const detail = Object.fromEntries(['task_id', 'project_id', 'node_id', 'status', 'kind', 'idempotency_key']
      .filter(key => typeof fields[key] === 'string' || typeof fields[key] === 'number')
      .map(key => [key, fields[key]]))
    const message = code === 'UPGRADE_REQUIRED' ? 'Updream 已停止支持本版本，请更新 Dopi 并安装新版组件。'
      : String(error.message || 'Updream 请求失败。')
    throw new UpdreamCommandError(message, code, detail)
  }
  if (!isJsonRecord(payload.data)) throw new UpdreamCommandError('Updream 响应缺少数据。', 'PROTOCOL_ERROR')
  return payload.data
}
