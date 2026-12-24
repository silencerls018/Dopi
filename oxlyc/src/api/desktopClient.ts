import { requireDesktopRuntime } from '../desktop/requireDesktopRuntime'
import type { ProviderKind } from '../desktop/providerKind'
import {
  openDesktopAgentsChatStream,
  type AgentsChatRequestDto,
  type AgentsChatStreamHandlers,
} from './desktopAgentsChatStream'

export {
  coerceAgentUsage,
  type AgentAttachmentPayload,
  type AgentsChatRequestDto,
  type AgentUsage,
  type AgentsChatResponseDto,
  type AgentsChatToolStreamPayload,
  type AgentsChatStreamEvent,
  type AgentChatV2ToolDecision,
  type AgentChatV2Session,
  type AgentsChatStreamHandlers,
} from './desktopAgentsChatStream'

export type BillingModelKind = 'text' | 'image' | 'video' | 'audio' | 'model3d'

export type ModelCatalogVendorAuthType = 'none' | 'bearer' | 'x-api-key' | 'query'
export type ModelCatalogVendorProviderKind = ProviderKind

export type ModelCatalogVendorDto = {
  key: string
  name: string
  enabled: boolean
  hasApiKey?: boolean
  elevenCli?: 'connected' | 'disconnected'
  baseUrlHint?: string | null
  authType?: ModelCatalogVendorAuthType
  authHeader?: string | null
  authQueryParam?: string | null
  providerKind?: ModelCatalogVendorProviderKind
  meta?: unknown
  createdAt: string
  updatedAt: string
}

export type ModelCatalogModelDto = {
  imageTaskKinds?: Array<'text_to_image'|'image_edit'>
  modelKey: string
  vendorKey: string
  modelAlias?: string | null
  labelZh: string
  kind: BillingModelKind
  enabled: boolean
  meta?: unknown
  pricing?: {
    cost: number
    enabled: boolean
    createdAt?: string
    updatedAt?: string
    specCosts: Array<{
      specKey: string
      cost: number
      enabled: boolean
      createdAt?: string
      updatedAt?: string
    }>
  }
  createdAt: string
  updatedAt: string
}

export async function workbenchAgentsChatStream(
  payload: AgentsChatRequestDto,
  handlers: AgentsChatStreamHandlers,
): Promise<() => void> {
  return openDesktopAgentsChatStream(payload, handlers)
}

/** Wipe the backend conversation memory for a sessionKey ("新对话"). */
export async function clearWorkbenchAgentSession(sessionKey: string): Promise<void> {
  await requireDesktopRuntime('clear agent session').agents.clearChatV2Session(sessionKey)
}

/** 会话历史:从线程气泡重建该 sessionKey 的模型工作缓存(翻回旧对话接着聊)。 */
export async function seedWorkbenchAgentSession(
  sessionKey: string,
  messages: Array<{ role: string; content: string }>,
): Promise<void> {
  if (messages.length === 0) return
  await requireDesktopRuntime('seed agent session').agents.seedChatV2Session?.(sessionKey, messages)
}
