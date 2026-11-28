import type { CanvasSetupClient, CanvasSetupSnapshot } from './canvasClientSetup'
import type { CanvasChatActivity } from './canvasChat'
import type { CanvasAssistantAttachment } from './canvasAttachments'

/** Renderer/main contract for the independent native canvas assistant. */
export const NATIVE_CANVAS_AGENTS = ['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'doubaocli', 'trae', 'minimax', 'traedesktop'] as const
export type NativeCanvasAgent = typeof NATIVE_CANVAS_AGENTS[number]
export type CanvasAgentUsage = { agent: NativeCanvasAgent | 'hermes'; purpose: 'canvas' | 'drama' }
export const NATIVE_CANVAS_AGENT_NAMES: Record<NativeCanvasAgent, string> = {
  codex: 'Codex', workbuddy: 'WorkBuddy', qoder: 'Qoder', gemini: 'Gemini', doubao: '豆包', doubaocli: '豆包官方 CLI',
  trae: 'TRAE', minimax: 'MiniMax Code', traedesktop: 'TRAE CN',
}
export const isNativeCanvasAgent = (value: unknown): value is NativeCanvasAgent =>
  typeof value === 'string' && (NATIVE_CANVAS_AGENTS as readonly string[]).includes(value)
export type NativeCanvasSkill = {
  id: string; name: string; description: string; source: 'builtin' | 'user'; hasScripts: boolean
}
/** Accepted only for historical selections/queues; these are no longer manual menu entries. */
export const LEGACY_NATIVE_CANVAS_SKILL_IDS = ['builtin:canvas-organize', 'builtin:text-writing'] as const

/** Display-only record of the Skill attached to this user message. Never prepend it to user text. */
export type NativeCanvasMessageSkill = { id: string; name: string; status?: 'provided' }
export type NativeCanvasModel = {
  id: string; name: string; isDefault?: boolean
  contextWindow?: import('./canvasContextWindow').CanvasContextWindow
  /** The client advertised this model but rejected or did not confirm its configuration. */
  unavailableReason?: string
  /** Only levels explicitly advertised by this native model. Missing means unknown. */
  reasoningEfforts?: string[]
  /** Effective canvas default. Existing Codex/WorkBuddy retain their historical medium intent;
   * newly connected providers use a verified native default when available. */
  defaultReasoningEffort?: string
}
export type NativeCanvasModels = {
  installed: boolean; loggedIn: boolean; message: string
  /** User-relevant differences between native clients, such as unavailable local scripts. */
  capabilityNote?: string
  models: NativeCanvasModel[]
}
/** Installation is local evidence; login is unknown until the user verifies it. */
export type NativeCanvasConnectionStatus = {
  installed: boolean
  authState: 'unknown' | 'required' | 'verified' | 'error'
  message: string
  resolvedPath?: string
  modelCount?: number
}
export type NativeCanvasLoginResult = { ok: boolean; error?: string }
export type NativeCanvasTextCompatibility = { enabled: boolean; warnings?: string[] }
export type NativeCanvasRequest = {
  assetFeedback?: import('./canvasAssetFeedback').AssetFeedbackMode
  assetReference?: string
  agent?: NativeCanvasAgent
  draftToken?: string
  requestId: string; projectId: string; canvasId: string; threadId: string
  message: string; model: string; skillIds: string[]
  reasoningEffort?: string
  contextWindow?: number
  selectedNodeIds?: string[]
  attachments?: CanvasAssistantAttachment[]
}
export type NativeCanvasResult = {
  text: string
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number; cachedPromptTokens?: number }
}
export type NativeCanvasApprovalRequest = { id: string; kind: 'command' | 'file'; description: string }
export type NativeCanvasSteer = (messageId: string, text: string) => Promise<void>
export type NativeCanvasEvent =
  | { type: 'content-delta'; delta: string }
  | { type: 'canvas-activity'; activity: CanvasChatActivity }
  | { type: 'runtime-status'; label: string }
  | { type: 'steer-availability'; available: boolean }
  | { type: 'skill-loaded'; skillId: string }
  | { type: 'approval'; approval: NativeCanvasApprovalRequest }
  | { type: 'result'; result: NativeCanvasResult }
  | { type: 'error'; message: string }
export type NativeCanvasBridge = {
  usage: () => Promise<CanvasAgentUsage[]>
  textCompatibility: () => Promise<NativeCanvasTextCompatibility>
  setTextCompatibility: (enabled: boolean) => Promise<NativeCanvasTextCompatibility>
  onTextCompatibilityChanged: (callback: (state: NativeCanvasTextCompatibility) => void) => () => void
  connectionStatus: (agent: NativeCanvasAgent, verify?: boolean) => Promise<NativeCanvasConnectionStatus>
  clientSetup: () => Promise<CanvasSetupSnapshot>
  onClientSetupChanged: (callback: (state: CanvasSetupSnapshot) => void) => () => void
  refreshClients: () => Promise<void>
  installClient: (agent: CanvasSetupClient, action: 'install' | 'update') => Promise<void>
  login: (agent: NativeCanvasAgent, region?: 'cn' | 'global') => Promise<NativeCanvasLoginResult>
  models: (agent?: NativeCanvasAgent, force?: boolean) => Promise<NativeCanvasModels>
  skills: () => Promise<NativeCanvasSkill[]>
  importSkill: (kind: 'file' | 'directory') => Promise<NativeCanvasSkill | null>
  deleteSkill: (id: string) => Promise<void>
  start: (input: NativeCanvasRequest) => Promise<{ sessionId: string }>
  cancel: (sessionId: string) => Promise<void>
  steer: (sessionId: string, messageId: string, text: string) => Promise<void>
  approve: (sessionId: string, approvalId: string, approved: boolean) => Promise<void>
  onEvent: (sessionId: string, callback: (event: NativeCanvasEvent) => void) => () => void
}
