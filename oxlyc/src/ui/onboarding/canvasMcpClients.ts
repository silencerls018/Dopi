import type { McpClientKey, McpInfo, McpPolicy } from '../../desktop/mcpBridgeTypes'

export const mcpClients = ['codex', 'claude', 'workbuddy', 'cursor', 'qoder', 'other'] as const
export type CanvasMcpClient = typeof mcpClients[number]
export const clientNames = { codex: 'Codex', claude: 'Claude Code', workbuddy: 'WorkBuddy', cursor: 'Cursor', qoder: 'Qoder' }

export function managedClient(key: CanvasMcpClient): key is McpClientKey {
  return key === 'codex' || key === 'claude' || key === 'cursor'
}

export function initialClient(info: McpInfo) {
  return mcpClients.find(key => managedClient(key) && info.clients[key].installed) ?? 'codex'
}

// New connections get the complete Dopi catalog. Existing client policy wins,
// even after an application update or a reconnect to a new installation path.
export const firstConnection: McpPolicy = { readOnly: false, canvasProfile: false }

// The main process generates all four variants from this installation's launcher.
// Other clients accept the same mcpServers JSON. Never reuse the installed
// Claude policy, parse the user's configuration file, or copy a weaker variant.
export function connectionPlan(info: McpInfo, key: CanvasMcpClient, draft: McpPolicy | null) {
  const client = managedClient(key) ? info.clients[key] : undefined
  const installed = !!client?.installed
  const saved = installed ? client?.policy : undefined
  const policy = draft ?? saved ?? firstConnection
  const changed = !!saved && (saved.readOnly !== policy.readOnly || saved.canvasProfile !== policy.canvasProfile)
  const templates = (client ?? info.clients.claude).snippets
  const variant = policy.readOnly ? (policy.canvasProfile ? 'readOnlyCanvas' : 'readOnly')
    : (policy.canvasProfile ? 'canvas' : 'standard')
  const issue = client?.configIssue
  const snippet = issue || (installed && !saved) ? undefined : templates?.[variant]
  return { installed, policy, changed, snippet, issue, path: client?.configPath, format: key === 'codex' ? 'TOML' : 'JSON' }
}

export function singleServer(snippet: string) {
  try {
    const server = JSON.parse(snippet)?.mcpServers?.oxlyc
    if (typeof server?.command === 'string' && server.env?.OXLYC_MCP_STDIO === '1') return JSON.stringify(server, null, 2)
  } catch { /* Not a complete JSON template. */ }
  return undefined
}
