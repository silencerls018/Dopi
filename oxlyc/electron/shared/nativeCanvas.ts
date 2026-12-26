import type { CanvasLogoutClient, CanvasSetupClient, CanvasSetupSnapshot } from './canvasClientSetup'
import type { CanvasChatActivity } from './canvasChat'
import type { CanvasAssistantAttachment } from './canvasAttachments'

/** Renderer/main contract for the independent native canvas assistant. */
export const NATIVE_CANVAS_AGENTS = ['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'doubaocli', 'trae', 'minimax', 'traedesktop', 'zcode'] as const
export type NativeCanvasAgent = typeof NATIVE_CANVAS_AGENTS[number]
export const WINDOWS_PATH_CLIENTS = ['doubao', 'doubaocli', 'traedesktop', 'trae', 'workbuddy', 'qoder', 'zcode'] as const
export type WindowsPathClient = typeof WINDOWS_PATH_CLIENTS[number]
export const supportsWindowsClientPath = (agent: string): agent is WindowsPathClient =>
  (WINDOWS_PATH_CLIENTS as readonly string[]).includes(agent)
export const WINDOWS_CLIENT_FILE_NAMES: Record<WindowsPathClient, string[]> = {
  doubao: ['Doubao.exe'], doubaocli: ['doubao.exe'], traedesktop: ['Trae CN.exe'],
  trae: ['traex.exe', 'traecli.exe', 'trae-cli.exe'], zcode: ['ZCode.exe'],
  workbuddy: ['codebuddy.exe', 'codebuddy-code.exe', 'codebuddy'], qoder: ['Qoder.exe', 'Qoder CN.exe', 'qodercli.exe'],
}
export type ClientPathAction = 'status' | 'choose' | 'auto' | 'refresh'
export type ClientPathStatus = { configured: string; resolved: string; cancelled?: boolean }
export type CanvasAgentUsage = { agent: NativeCanvasAgent | 'hermes'; purpose: 'canvas' | 'drama' }
export const NATIVE_CANVAS_AGENT_NAMES: Record<NativeCanvasAgent, string> = {
  codex: 'Codex', workbuddy: 'WorkBuddy', qoder: 'Qoder', gemini: 'Gemini', doubao: '豆包', doubaocli: '豆包官方 CLI',
  trae: 'TRAE', minimax: 'MiniMax Code', traedesktop: 'TRAE CN', zcode: 'ZCode',
}
export const isNativeCanvasAgent = (value: unknown): value is NativeCanvasAgent =>
  typeof value === 'string' && (NATIVE_CANVAS_AGENTS as readonly string[]).includes(value)
export type NativeCanvasSkill = {
  id: string; name: string; description: string; source: 'builtin' | 'user'; hasScripts: boolean
  /** Optional user label for the picker. The package and execution name stays in name. */
  displayName?: string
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
  /** A successful CLI probe can return zero models without proving login state. */
  emptyCatalog?: true
  /** Opaque identity of the verified Doubao desktop account, used to route its canvas chats. */
  accountKey?: string
  /** User-relevant differences between native clients, such as unavailable local scripts. */
  capabilityNote?: string
  models: NativeCanvasModel[]
}
/** Installation is local evidence; login is unknown until the user verifies it. */
export type NativeCanvasConnectionStatus = {
  configuredPath?: string
  installed: boolean
  authState: 'unknown' | 'required' | 'verified' | 'error'
  message: string
  resolvedPath?: string
  modelCount?: number
}
export type NativeCanvasLoginResult = { ok: boolean; error?: string }
export type CanvasAccountInfo = { label?: string; canLogout: boolean }
export type CanvasLogoutResult = NativeCanvasLoginResult & { cancelled?: boolean; signedOut?: boolean }
export type NativeCanvasTextCompatibility = { enabled: boolean; warnings?: string[] }
export type NativeCanvasRequest = {
  /** Supplied only as a fallback for a missing local client mapping. */
  recoveryDialogue?: import('./canvasDialogue').CanvasDialoguePair[]
  /** Public selection and prior dialogue only. Credentials always come from the host. */
  directApi?: { vendorKey: string; modelKey: string; history: Array<{ role: 'user' | 'assistant'; content: string }> }
  sceneReference?: import('./canvasScriptReference').CanvasScriptReference
  clarification?: import('./canvasChat').CanvasClarificationStep[]
  expectedDoubaoAccount?: string
  assetFeedback?: import('./canvasAssetFeedback').AssetFeedbackMode
  assetFeedbackCardId?: string
  promptEdit?: import('./canvasPromptEdit').CanvasPromptEdit
  assetReference?: string
  chatDraft?: string
  agent?: NativeCanvasAgent
  draftToken?: string
  canvasTurnToken?: string
  requestId: string; projectId: string; canvasId: string; threadId: string
  message: string; model: string; skillIds: string[]
  reasoningEffort?: string
  contextWindow?: number
  selectedNodeIds?: string[]
  canvasFocus?: import('./canvasFocus').CanvasFocus
  attachments?: CanvasAssistantAttachment[]
  priorDocuments?: CanvasAssistantAttachment[]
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
  | { type: 'steer-availability'; available: boolean; mode?: 'interrupt' }
  | { type: 'skill-loaded'; skillId: string }
  | { type: 'approval'; approval: NativeCanvasApprovalRequest }
  | { type: 'result'; result: NativeCanvasResult }
  | { type: 'error'; message: string }
export type SkillFolderResult = { ok: true; bytes: Uint8Array; count: number } | { ok: false; error: string }
export type NativeCanvasBridge = {
  clientPath?: (agent: NativeCanvasAgent, action: ClientPathAction) => Promise<ClientPathStatus>
  readonly directApi?: true
  reserveTurn: (scope: CanvasTurnScope) => Promise<string>
  usage: () => Promise<CanvasAgentUsage[]>
  textCompatibility: () => Promise<NativeCanvasTextCompatibility>
  setTextCompatibility: (enabled: boolean) => Promise<NativeCanvasTextCompatibility>
  onTextCompatibilityChanged: (callback: (state: NativeCanvasTextCompatibility) => void) => () => void
  connectionStatus: (agent: NativeCanvasAgent, verify?: boolean) => Promise<NativeCanvasConnectionStatus>
  openDoubaoAccountSwitcher: () => Promise<NativeCanvasLoginResult>
  openZCodeWorkspace?: () => Promise<NativeCanvasLoginResult>
  verifyDoubaoChatAccount?: (projectId: string, canvasId: string, threadId: string, accountKey: string) => Promise<boolean>
  clientSetup: () => Promise<CanvasSetupSnapshot>
  onClientSetupChanged: (callback: (state: CanvasSetupSnapshot) => void) => () => void
  refreshClients: (client?: CanvasSetupClient) => Promise<void>
  installClient: (agent: CanvasSetupClient, action: 'install' | 'update') => Promise<void>
  login: (agent: NativeCanvasAgent, region?: 'cn' | 'global') => Promise<NativeCanvasLoginResult>
  accountInfo?: (agent: NativeCanvasAgent) => Promise<CanvasAccountInfo>
  logout?: (agent: CanvasLogoutClient, action: 'logout' | 'switch', region?: 'cn' | 'global') => Promise<CanvasLogoutResult>
  models: (agent?: NativeCanvasAgent, force?: boolean) => Promise<NativeCanvasModels>
  skills: () => Promise<NativeCanvasSkill[]>
  prepareSkillFolder?: (folder: File, projectId: string) => Promise<SkillFolderResult>
  importSkill: (kind: 'file' | 'directory') => Promise<NativeCanvasSkill | null>
  renameSkill: (id: string, displayName: string) => Promise<NativeCanvasSkill>
  deleteSkill: (id: string) => Promise<void>
  start: (input: NativeCanvasRequest) => Promise<{ sessionId: string }>
  cancel: (sessionId: string, waitForRelease?: boolean) => Promise<void>
  steer: (sessionId: string, messageId: string, text: string, mode?: 'interrupt') => Promise<void>
  approve: (sessionId: string, approvalId: string, approved: boolean) => Promise<void>
  onEvent: (sessionId: string, callback: (event: NativeCanvasEvent) => void) => () => void
}
export type CanvasTurnScope = {
  projectId: string; canvasId: string; threadId: string; roleId: string
  /** Explicit destination within this project. The role and transcript stay bound to canvasId. */
  operationCanvasId?: string
  scriptRouting?: import('./scriptRouting').ScriptRouting
}
