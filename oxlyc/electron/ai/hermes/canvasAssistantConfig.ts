/** Hermes' native configuration keys, scoped to an application-owned canvas profile. */
export function canvasAssistantConfig(previous: Record<string, unknown>, server: string, url: string, token: string): Record<string, unknown> {
  return { ...previous,
    toolsets: [server], platform_toolsets: { api_server: [server] },
    platforms: { api_server: { enabled: false } }, plugins: { enabled: [] },
    mcp_servers: { [server]: { url, headers: { Authorization: `Bearer ${token}` }, enabled: true, timeout: 600 } },
    skills: { auto_load: [] }, memory: { memory_enabled: false, user_profile_enabled: false },
  }
}
