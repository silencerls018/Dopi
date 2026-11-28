import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { isSeq, parseDocument } from 'yaml'
import { hermesRoot } from '../ai/hermes/hermesHome'
import { readMcpPort } from '../capabilityCore/lockfile'
import { readToken } from '../capabilityCore/security'
import { renameSyncWithRetry } from '../jsonFile'
import { libtvMcpConfigured } from './libtvMcpStore'

// Own a distinct key; never replace a user's directly configured `libtv` server.
export const LIBTV_HERMES_SERVER = 'oxlyc_libtv'
export function libtvMcpServerName(profile: string): string {
  return profile === 'oxlyc' ? LIBTV_HERMES_SERVER : `${LIBTV_HERMES_SERVER}_${createHash('sha256').update(profile).digest('hex').slice(0, 16)}`
}
export function withLibtvMcpRegistration(text: string, url: string, token: string, enabled: boolean, profile = 'oxlyc'): string {
  const doc = parseDocument(text)
  if (doc.errors.length) throw new Error('Hermes 配置无法解析，未覆盖原文件。')
  const serverName = libtvMcpServerName(profile)
  const serverPath = ['mcp_servers', serverName]
  if (!enabled && !doc.hasIn(serverPath)) return text
  if (!/^http:\/\/127\.0\.0\.1:\d+\/libtv-mcp$/.test(url) || !token) throw new Error('Invalid local LibTV MCP endpoint')
  // Use Hermes' official schema cache on later starts; first discovery still validates the live service.
  doc.setIn(serverPath, { url, headers: { Authorization: `Bearer ${token}` }, enabled, lazy: true, timeout: 1200, connect_timeout: 30 })
  const tools = doc.getIn(['platform_toolsets', 'api_server'], true)
  if (isSeq(tools)) {
    const values = tools.toJSON() as unknown[]
    const next = values.filter(value => value !== serverName)
    if (enabled) next.push(serverName)
    if (JSON.stringify(next) !== JSON.stringify(values)) doc.setIn(['platform_toolsets', 'api_server'], next)
  }
  return doc.toString()
}

/** Applies only to the app's already managed profiles, leaving unrelated BOT/user profiles alone. */
export function syncLibtvMcpProfiles(): number {
  const port = readMcpPort(), token = readToken()
  if (!port || !token) throw new Error('项目 Agent 服务尚未就绪，请重启项目后重试。')
  const root = hermesRoot()
  const profiles = [{ name: 'default', home: root }]
  const directory = path.join(root, 'profiles')
  if (fs.existsSync(directory)) for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(entry.name)) profiles.push({ name: entry.name, home: path.join(directory, entry.name) })
  }
  let updated = 0
  for (const profile of profiles) {
    const file = path.join(profile.home, 'config.yaml')
    if (!fs.existsSync(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    const doc = parseDocument(text)
    if (doc.errors.length) continue
    const servers = (doc.toJS() as { mcp_servers?: Record<string, unknown> } | null)?.mcp_servers
    if (!servers || !Object.keys(servers).some(key => key === 'oxlyc' || /^oxlyc_[a-f0-9]{16}$/.test(key))) continue
    const next = withLibtvMcpRegistration(text, `http://127.0.0.1:${port}/libtv-mcp`, token, libtvMcpConfigured(), profile.name)
    if (next === text) continue
    fs.copyFileSync(file, `${file}.libtv-mcp-backup`)
    fs.writeFileSync(`${file}.libtv-mcp-tmp`, next)
    renameSyncWithRetry(`${file}.libtv-mcp-tmp`, file)
    updated++
  }
  return updated
}
