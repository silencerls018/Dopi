import { createHash } from 'node:crypto'

import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../../shared/canvasCreativeSkills'

export type HermesCanvasTools = 'directory' | 'writingSkill' | 'preview' | 'attachments' | 'plainChat'

export const CANVAS_TOOL_PROTOCOL_PLUGIN = 'oxlyc-canvas-tool-protocol'

export function canvasToolsEnabled(mode: HermesCanvasTools) {
  return mode !== 'preview' && mode !== 'plainChat'
}

export function canvasProfileName({ projectId, canvasId, threadId }: { projectId: string; canvasId: string; threadId?: string }, mode?: HermesCanvasTools): string {
  // Preserve all existing profile names. Only text-only chat needs a separate
  // Hermes home with its own transcript, SOUL and cached tool configuration.
  const owner = { projectId, canvasId, threadId, ...(mode === 'plainChat' && { purpose: mode }) }
  return 'canvas-' + createHash('sha256').update(JSON.stringify(owner)).digest('hex').slice(0, 20)
}

/** Hermes' native configuration keys, scoped to an application-owned canvas profile. */
export function canvasAssistantConfig(previous: Record<string, unknown>, server: string, url: string, token: string, protocolInstalled = false, mode: HermesCanvasTools = 'directory'): Record<string, unknown> {
  const tools = previous.tools && typeof previous.tools === 'object' && !Array.isArray(previous.tools)
    ? previous.tools as Record<string, unknown> : {}
  const toolsets = canvasToolsEnabled(mode) ? [server] : []
  const include = mode === 'writingSkill' ? [CANVAS_CREATIVE_SKILL_TOOL]
    : mode === 'attachments' ? [CANVAS_CHAT_ATTACHMENT_TOOL] : undefined
  return { ...previous,
    toolsets, platform_toolsets: { api_server: toolsets },
    // This profile has one small, scoped MCP catalog. Send its callable schemas
    // on each turn, including when resuming a transcript with stale search results.
    tools: { ...tools, tool_search: { enabled: 'off' } },
    platforms: { api_server: { enabled: false } }, plugins: { enabled: protocolInstalled ? [CANVAS_TOOL_PROTOCOL_PLUGIN] : [] },
    mcp_servers: toolsets.length ? { [server]: { url, headers: { Authorization: `Bearer ${token}` }, enabled: true, timeout: 600,
      ...(include && { tools: { include, resources: false, prompts: false } }) } } : {},
    skills: { auto_load: [] }, memory: { memory_enabled: false, user_profile_enabled: false },
  }
}
